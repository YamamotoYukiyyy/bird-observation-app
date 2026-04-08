const CONFIG_KEY = "birdSupabaseConfig.v1";
const CIRCLE_ID = "circle-1";
const IMPORT_ROW_LIMIT = 500;

export function loadSupabaseConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { url: "", anonKey: "" };
    const parsed = JSON.parse(raw);
    return { url: parsed.url || "", anonKey: parsed.anonKey || "" };
  } catch (_) {
    return { url: "", anonKey: "" };
  }
}

export function saveSupabaseConfig(url, anonKey) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ url, anonKey }));
}

export class BirdSupabaseClient {
  constructor() {
    this.client = null;
    this.channel = null;
  }

  get isReady() {
    return Boolean(this.client);
  }

  async init(url, anonKey) {
    const cleanedUrl = String(url || "").trim();
    const cleanedKey = String(anonKey || "").trim();
    if (!cleanedUrl || !cleanedKey) throw new Error("Supabase接続情報が不足しています。");
    const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    this.client = mod.createClient(cleanedUrl, cleanedKey, {
      auth: { persistSession: false }
    });
    saveSupabaseConfig(cleanedUrl, cleanedKey);
  }

  async loadAllData() {
    this.assertReady();
    const [membersRes, postsRes, obsRes] = await Promise.all([
      this.client.from("members").select("id,display_name,circle_id,joined_at"),
      this.client.from("posts").select("id,circle_id,author_id,note,posted_at,created_at,updated_at,location,created_by"),
      this.client.from("observations").select("id,post_id,species,count,created_by")
    ]);
    this.throwIfError(membersRes.error);
    this.throwIfError(postsRes.error);
    this.throwIfError(obsRes.error);
    return {
      members: membersRes.data || [],
      posts: postsRes.data || [],
      observations: obsRes.data || []
    };
  }

  async upsertMember(member) {
    this.assertReady();
    const res = await this.client.from("members").upsert(member, { onConflict: "id" }).select("*").single();
    this.throwIfError(res.error);
    return res.data;
  }

  async createPostWithObservations(post, observations) {
    this.assertReady();
    const postRes = await this.client.from("posts").insert(post).select("*").single();
    this.throwIfError(postRes.error);
    if (observations.length > 0) {
      const obsRows = observations.map((item) => ({
        ...item,
        post_id: post.id,
        created_by: post.author_id
      }));
      const obsRes = await this.client.from("observations").insert(obsRows);
      this.throwIfError(obsRes.error);
    }
  }

  async updatePostWithObservations(postId, patchPost, observations) {
    this.assertReady();
    const updateRes = await this.client.from("posts").update(patchPost).eq("id", postId);
    this.throwIfError(updateRes.error);
    const delRes = await this.client.from("observations").delete().eq("post_id", postId);
    this.throwIfError(delRes.error);
    if (observations.length > 0) {
      const obsRows = observations.map((item) => ({
        ...item,
        post_id: postId,
        created_by: patchPost.created_by
      }));
      const insRes = await this.client.from("observations").insert(obsRows);
      this.throwIfError(insRes.error);
    }
  }

  async deletePost(postId) {
    this.assertReady();
    const obsRes = await this.client.from("observations").delete().eq("post_id", postId);
    this.throwIfError(obsRes.error);
    const postRes = await this.client.from("posts").delete().eq("id", postId);
    this.throwIfError(postRes.error);
  }

  async importObservationRows(rows) {
    this.assertReady();
    if (rows.length > IMPORT_ROW_LIMIT) {
      throw new Error(`CSVは1回あたり${IMPORT_ROW_LIMIT}行までです。`);
    }
    const membersByName = new Map();
    const postsToInsert = [];
    const observationsToInsert = [];
    const dedupe = new Set();
    let skipped = 0;

    for (const row of rows) {
      const key = `${row.observed_at}|${row.species}|${row.count}|${row.author_name}`;
      if (dedupe.has(key)) {
        skipped += 1;
        continue;
      }
      dedupe.add(key);

      let authorId = membersByName.get(row.author_name);
      if (!authorId) {
        authorId = `member-import-${crypto.randomUUID()}`;
        membersByName.set(row.author_name, authorId);
      }
      const postId = `post-import-${crypto.randomUUID()}`;
      postsToInsert.push({
        id: postId,
        circle_id: CIRCLE_ID,
        author_id: authorId,
        note: row.note || "",
        posted_at: row.observed_at,
        created_at: row.observed_at,
        updated_at: row.observed_at,
        location: null,
        created_by: authorId
      });
      observationsToInsert.push({
        id: `obs-import-${crypto.randomUUID()}`,
        post_id: postId,
        species: row.species,
        count: row.count,
        created_by: authorId
      });
    }

    if (membersByName.size > 0) {
      const members = [...membersByName.entries()].map(([name, id]) => ({
        id,
        display_name: name,
        circle_id: CIRCLE_ID,
        joined_at: new Date().toISOString()
      }));
      const memberRes = await this.client.from("members").upsert(members, { onConflict: "id" });
      this.throwIfError(memberRes.error);
    }
    if (postsToInsert.length > 0) {
      const postRes = await this.client.from("posts").insert(postsToInsert);
      this.throwIfError(postRes.error);
    }
    if (observationsToInsert.length > 0) {
      const obsRes = await this.client.from("observations").insert(observationsToInsert);
      this.throwIfError(obsRes.error);
    }
    return { inserted: observationsToInsert.length, skipped };
  }

  subscribe(onChange) {
    this.assertReady();
    this.unsubscribe();
    this.channel = this.client
      .channel("bird-shared-channel")
      .on("postgres_changes", { event: "*", schema: "public", table: "members" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "observations" }, onChange)
      .subscribe();
  }

  unsubscribe() {
    if (this.channel && this.client) {
      this.client.removeChannel(this.channel);
    }
    this.channel = null;
  }

  assertReady() {
    if (!this.client) throw new Error("Supabaseに接続されていません。");
  }

  throwIfError(error) {
    if (error) throw new Error(error.message || "Supabase操作に失敗しました。");
  }
}
