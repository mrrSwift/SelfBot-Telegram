/* =========================================================================
 *  Telegram Self-Bot — Multi-Account + Hono Web Panel
 *  ➜ Auth with 2 roles: admin (full) · signer (add accounts only)
 *  ➜ Custom prefix · Channel mirror · Bio clock · Chats viewer
 *  TypeScript + teleproto + Mongoose
 *  Ported from MadelineProto (PHP) — SjD, Mr Swift, SylvanasWindruner
 * ========================================================================= */

import { TelegramClient, Api } from "teleproto";
import { StringSession } from "teleproto/sessions";
import { NewMessage, type NewMessageEvent } from "teleproto/events";
import { CustomFile } from "teleproto/client/uploads.js";
import mongoose, { Schema, model, type Model } from "mongoose";
import { Hono, type Context, type Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import crypto from "node:crypto";
import { log } from "node:console";

/* =================================================================== */
/*  🔧 CONFIG                                                          */
/* =================================================================== */

const API_ID    = Number(process.env.API_ID ?? 123456);
const API_HASH  = process.env.API_HASH ?? "your_api_hash";
const MONGO_URI = process.env.MONGO_URI ?? "mongodb://127.0.0.1:27017/telegram_selfbot";
const PORT      = Number(process.env.PORT ?? 3000);
const PROXY     = process.env.PROXY === "true";
const PROXY_SERVER = process.env.PROXY_SERVER;
const PROXY_PORT   = process.env.PROXY_PORT;

/* ---------- Dashboard users ---------- */
type Role = "admin" | "signer";

const USERS: { username: string; password: string; role: Role }[] = [
  {
    username: process.env.DASH_USER  ?? "admin",
    password: process.env.DASH_PASS  ?? "admin",
    role: "admin",
  },
  {
    username: process.env.DASH_USER2 ?? "signer",
    password: process.env.DASH_PASS2 ?? "signer",
    role: "signer",
  },
];

const SESSION_SECRET = process.env.SESSION_SECRET ?? crypto.randomBytes(32).toString("hex");
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;   // 7 days

const DEVICE = {
  deviceModel:   "iPhone 17 Pro Max",
  systemVersion: "26.2",
  appVersion:    "12.9.3",
  langCode:       "en",
  systemLangCode: "en",
};

const DEFAULT_PREFIX = "$";

/* =================================================================== */
/*  📨 Forward kinds                                                   */
/* =================================================================== */

const FORWARD_KINDS = [
  "text", "image", "video", "voice",
  "audio", "document", "sticker", "gif",
] as const;
type ForwardKind = typeof FORWARD_KINDS[number];

const DEFAULT_FORWARD_OPTION: Record<ForwardKind, boolean> = {
  text: true, image: true, video: true, voice: true,
  audio: true, document: true, sticker: true, gif: true,
};

/* =================================================================== */
/*  💾 Mongoose models                                                 */
/* =================================================================== */

const AccountSchema = new Schema(
  {
    name:  { type: String, default: "My Account" },
    phone: { type: String, required: true, unique: true },
    session: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "code", "password", "active", "error", "stopped"],
      default: "pending",
    },
    createdBy: { type: String, default: "" },
    lastError: { type: String, default: "" },
    lastSeen:  { type: Date, default: () => new Date() },
  },
  { timestamps: true, collection: "accounts" },
);
const Account: Model<any> =
  (mongoose.models.Account as Model<any>) ?? model("Account", AccountSchema);

const ForwardOptionSchema = new Schema(
  {
    text:     { type: Boolean, default: true },
    image:    { type: Boolean, default: true },
    video:    { type: Boolean, default: true },
    voice:    { type: Boolean, default: true },
    audio:    { type: Boolean, default: true },
    document: { type: Boolean, default: true },
    sticker:  { type: Boolean, default: true },
    gif:      { type: Boolean, default: true },
  },
  { _id: false },
);

const SenderEntrySchema = new Schema(
  {
    source:        { type: String, required: true },
    dest:          { type: [String], default: [] },
    forwardOption: { type: ForwardOptionSchema, default: () => ({}) },
  },
  { _id: false },
);

const StateSchema = new Schema(
  {
    key:       { type: String, required: true, unique: true },
    prefix:    { type: String, default: DEFAULT_PREFIX },
    power:     { type: String, enum: ["on", "off"], default: "on" },
    typing:    { type: String, enum: ["on", "off"], default: "off" },
    echo:      { type: String, enum: ["on", "off"], default: "off" },
    markread:  { type: String, enum: ["on", "off"], default: "off" },
    poker:     { type: String, enum: ["on", "off"], default: "off" },
    online:    { type: String, enum: ["on", "off"], default: "off" },
    enemies:   { type: [Number], default: [] },
    answering: { type: Map, of: String, default: {} },
    sender:    { type: [SenderEntrySchema], default: [] },
    lastOooReset: { type: Date, default: () => new Date() },

    bioClock:      { type: String, enum: ["on", "off"], default: "off" },
    originalBio:   { type: String, default: "" },
    lastBioUpdate: { type: Date, default: () => new Date() },
  },
  { timestamps: true, collection: "state" },
);
const State: Model<any> =
  (mongoose.models.State as Model<any>) ?? model("State", StateSchema);

/* =================================================================== */
/*  🔞 Profanity list                                                  */
/* =================================================================== */

const FOHSH_LIST: string[] = [
  "گص کش","کس ننه","کص ننت","کس خواهر","کس خوار","کس خارت","کس ابجیت",
  "کص لیس","ساک بزن","ساک مجلسی","ننه الکسیس","نن الکسیس","ناموستو گاییدم",
  "ننه زنا","کس خل","کس مخ","کس مغز","کس مغذ","خوارکس","خوار کس","خواهرکس",
  "خواهر کس","حروم زاده","حرومزاده","خار کس","تخم سگ","پدر سگ","پدرسگ",
  "پدر صگ","پدرصگ","ننه سگ","نن سگ","نن صگ","ننه صگ","ننه خراب","تخخخخخخخخخ",
  "نن خراب","مادر سگ","مادر خراب","مادرتو گاییدم","تخم جن","ننه حمومی",
  "نن حمومی","نن گشاد","ننه گشاد","نن خایه خور","نن ممه","کس عمت","کس کش",
  "کس بیبیت","کص عمت","کص خالت","کس بابا","کس خر","کس کون","کس مامیت",
  "کس مادرن","مادر کسده","خوار کسده","ننه کس","بیناموس","بی ناموس",
  "شل ناموس","سگ ناموس","ننه جندتو گاییدم باو ","چچچچ نگاییدم سیک کن پلیز D:",
  "چچچچچچچ","لز ننع","بالا باش","ننت رو میگام","کیرم از پهنا تو کص ننت",
  "مادر کیر دزد","ننع حرومی","تونل تو کص ننت","کیر تک تک بکس تلع گلد تو کص ننت",
  "کص خوار بدخواه","خوار کصده","ننع باطل","حروم لقمع","ننه سگ ناموس",
  "منو ننت شما همه چچچچ","ننه کیر قاپ زن","ننع اوبی","ننه کیر دزد","ننه کیونی",
  "ننه کصپاره","زنا زادع","کیر سگ تو کص نتت پخخخ","ولد زنا","ننه خیابونی",
  "هیس بع کس حساسیت دارم","کص نگو ننه سگ که میکنمتتاااا","کص نن جندت",
  "ننه کونی","ننه زیرابی","بکن ننتم","ننع فاسد","ننه ساکر","کس ننع بدخواه",
  "نگاییدم","ننع شرطی","گی ننع","بابات شاشیدتت چچچچچچ","ننه ماهر","ننه کص",
  "کص ننت باو","سیک کن کص ننت نبینمت","کونده","ننه ولو","مادر جنده",
  "کص کپک زدع","ننع لنگی","ننه خیراتی","سجده کن سگ ننع","ننه کارتونی",
  "تکرار میکنم کص ننت","تلگرام تو کس ننت","کص خوارت","خوار کیونی","پا بزن چچچچچ",
  "گوز ننع","کیرم تو دهن ننت","ننع همگانی","کیرم تو کص زیدت",
  "کیر تو ممهای ابجیت","ابجی سگ","کس دست ریدی با تایپ کردنت چچچ","ابجی جنده",
  "ننع سگ سیبیل","بده بکنیم چچچچ","کص ناموس","ریدم پس کلت چچچچچ","ننه شل",
  "ننع قسطی","ننه ول","دست و پا نزن کس ننع","خوارتو گاییدم","محوی!؟",
  "ننت خوبع!؟","کس زنت","شاش ننع","ننه حیاطی /:","نن غسلی",
  "کیرم تو کس ننت بگو مرسی چچچچ","ابم تو کص ننت :/","فاک یور مادر خوار سگ پخخخ",
  "کیر سگ تو کص ننت","کص زن","ننه فراری","بکن ننتم من باو جمع کن ننه جنده /:::",
  "ننه جنده بیا واسم ساک بزن","حرف نزن که نکنمت هااا :|","کیر تو کص ننت😐",
  "کص کص کص ننت😂","کصصصص ننت جووون","سگ ننع","کیری فیس","کلع کیری",
  "تیز باش سیک کن نبینمت","فلج تیز باش چچچ","بیا ننتو ببر","کیرم تو بدخواه",
  "ننه کص طلا","ننه کون طلا","کس ننت بزارم بخندیم!؟","کیرم دهنت",
  "هر چی گفتی تو کص ننت خخخخخخخ","کص ناموست بای","کص ننت بای ://",
  "کص ناموست باعی تخخخخخ","کون گلابی!","ریدی آب قطع","کص کن ننتم کع","نن کونی",
  "نن خوشمزه","ننه لوس","نن یه چشم ","ننه چاقال","ننه جینده","ننه حرصی ",
  "نن لشی","نن تخمی","ننه بی هویت","نن کس","نن سکسی","نن فراری","لش ننه",
  "سگ ننه","شل ننه","ننه تخمی","ننه تونلی","ننه کوون","نن خشگل","نن جنده",
  "نن ول ","نن لش","کس نن ","نن کون","نن رایگان","نن خاردار","ننه کیر سوار",
  "نن پفیوز","نن محوی","ننه بگایی","ننه بمبی","نن خیابونی","نن عنی",
  "نن ساپورتی","نن لاشخور","ننه طلا","ننه عمومی","ننه هر جایی","نن دیوث",
  "نن ریدنی","نن بی وجود","ننه سیکی","ننه کییر","نن پولی","نن هرزه",
  "نن دهاتی","ننه ویندوزی","نن تایپی","نن برقی","نن شاشی","ننه درازی",
  "شل ننع","یکن ننتم که","آب چاقال","ننه جریده","ننه سگ سفید","آب کون",
  "ننه 85","ننه سوپری","بخورش","کس ن","خارکسده","گی پدر","زنا زاده",
  "زن جنده","ننع کیر خور","چچچچچ","تیز بالا","ننه سگو با کسشر در میره",
  "kos kesh","kir","kiri","nane lashi","kos","kharet","blis kirmo","دهاتی",
  "کیرم لا کص خارت","کیری","ننه لاشی","ممه","کص","کیر","بی خایه","ننه لش",
  "بی پدرمادر","خارکصده","کصکش",
];
const randomFohsh = () => FOHSH_LIST[Math.floor(Math.random() * FOHSH_LIST.length)];

/* =================================================================== */
/*  🧰 Helpers                                                         */
/* =================================================================== */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function tokenizeWithPrefix(raw: string, prefix: string) {
  const trimmed = raw.trim();
  if (!prefix || !trimmed.startsWith(prefix)) return null;
  const cleaned = trimmed.slice(prefix.length).trim();
  if (!cleaned) return null;
  const sp = cleaned.indexOf(" ");
  return {
    token: (sp === -1 ? cleaned : cleaned.slice(0, sp)).toLowerCase(),
    rest:  sp === -1 ? "" : cleaned.slice(sp + 1).trim(),
    raw:   trimmed,
  };
}

function detectMessageKind(msg: any): ForwardKind | "unknown" {
  const media = msg?.media;
  if (!media) return msg?.message ? "text" : "unknown";

  const cls: string = media.className ?? "";
  if (cls === "MessageMediaPhoto" || media.photo) return "image";
  if (cls === "MessageMediaWebPage") return "text";

  const doc = media.document;
  if (doc) {
    const attrs: any[] = doc.attributes ?? [];
    let video = false, voice = false, audio = false, sticker = false, gif = false;
    for (const a of attrs) {
      const ac: string = a.className ?? "";
      if (ac === "DocumentAttributeVideo") video = true;
      else if (ac === "DocumentAttributeAudio") {
        if (a.voice) voice = true; else audio = true;
      }
      else if (ac === "DocumentAttributeSticker") sticker = true;
      else if (ac === "DocumentAttributeAnimated") gif = true;
    }
    if (sticker) return "sticker";
    if (gif)     return "gif";
    if (video)   return "video";
    if (voice)   return "voice";
    if (audio)   return "audio";
    return "document";
  }
  if (cls === "MessageMediaDocument") return "document";
  return "unknown";
}

const BIO_LIMIT = 140;

/* =================================================================== */
/*  🔐 Session (cookie) helpers                                        */
/* =================================================================== */

function signSession(user: string, role: Role): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = `${user}|${role}|${exp}`;
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}|${sig}`;
}

function verifySession(token: string | undefined): { user: string; role: Role } | null {
  if (!token) return null;
  const parts = token.split("|");
  if (parts.length !== 4) return null;
  const [user, role, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  if (role !== "admin" && role !== "signer") return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET)
    .update(`${user}|${role}|${expStr}`).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  return { user, role: role as Role };
}

function findUser(username: string, password: string): { username: string; role: Role } | null {
  for (const u of USERS) {
    const uOk = username.length === u.username.length &&
      crypto.timingSafeEqual(Buffer.from(username), Buffer.from(u.username));
    const pOk = password.length === u.password.length &&
      crypto.timingSafeEqual(Buffer.from(password), Buffer.from(u.password));
    if (uOk && pOk) return { username: u.username, role: u.role };
  }
  return null;
}

/* =================================================================== */
/*  🤖 BotRuntime                                                      */
/* =================================================================== */

class BotRuntime {
  accountId: string;
  phone: string;
  sessionStr: string;
  client: TelegramClient;
  cache: any = null;
  adminId = 0;
  running = false;
  startedAt = 0;

  loginStep: "code" | "password" | "done" | "error" = "code";
  phoneCodeHash = "";
  loginError = "";

  private intervals: NodeJS.Timeout[] = [];
  private starting: Promise<void> | null = null;
  private chatsCache: { at: number; data: any[] } | null = null;
  private CHATS_TTL_MS = 30_000;

  constructor(accountId: string, phone: string, sessionStr = "") {
    this.accountId = accountId;
    this.phone = phone;
    this.sessionStr = sessionStr;
    this.client = this.buildClient(sessionStr);
  }

  private buildClient(sessionStr: string): TelegramClient {
    const base: any = { connectionRetries: 5, ...DEVICE };
    if (PROXY) {
      base.proxy = {
        ip: PROXY_SERVER || "127.0.0.1",
        port: Number.parseInt(PROXY_PORT || "12334"),
        socksType: 5,
      };
    }
    return new TelegramClient(new StringSession(sessionStr), API_ID, API_HASH, base);
  }

  async loadState(): Promise<any> {
    let doc = await State.findOne({ key: this.accountId });
    if (!doc) doc = await State.create({ key: this.accountId });
    this.cache = doc.toObject();
    if (!this.cache.prefix) {
      this.cache.prefix = DEFAULT_PREFIX;
      await State.updateOne({ key: this.accountId }, { $set: { prefix: DEFAULT_PREFIX } });
    }
    return this.cache;
  }
  async patchState(patch: Record<string, any>): Promise<void> {
    const doc = await State.findOneAndUpdate(
      { key: this.accountId }, { $set: patch }, { new: true, upsert: true },
    );
    this.cache = doc!.toObject();
  }
  getPrefix(): string { return this.cache?.prefix || DEFAULT_PREFIX; }

  /* ---------- answering map helpers (Mongoose returns a Map) ---------- */
  private getAnswer(key: string): string | undefined {
    const a = this.cache?.answering;
    if (!a) return undefined;
    if (typeof (a as any).get === "function") return (a as Map<string, string>).get(key);
    return (a as Record<string, string>)[key];
  }
  private answersEntries(): Array<[string, string]> {
    const a = this.cache?.answering;
    if (!a) return [];
    if (typeof (a as any).entries === "function") return Array.from((a as Map<string, string>).entries());
    return Object.entries(a as Record<string, string>);
  }

  /* ---------- chats ---------- */

  async listChats(force = false): Promise<any[]> {
    if (!this.running) throw new Error("bot not running");
    const now = Date.now();
    if (!force && this.chatsCache && now - this.chatsCache.at < this.CHATS_TTL_MS) {
      return this.chatsCache.data;
    }

    const dialogs: any[] = await (this.client as any).getDialogs({ limit: 500 });

    const out: any[] = dialogs.map((d: any) => {
      const ent: any = d.entity ?? {};
      const cls: string = ent.className ?? "";
      const idStr = String(d.id ?? ent.id ?? "");

      let type: "user" | "group" | "channel" | "unknown" = "unknown";
      if (cls === "User" || ent.firstName !== undefined || ent.bot !== undefined) type = "user";
      else if (cls === "Chat") type = "group";
      else if (cls === "Channel") type = ent.megagroup ? "group" : "channel";

      let title: string = d.title ?? d.name ?? "";
      if (!title) {
        if (type === "user") title = [ent.firstName, ent.lastName].filter(Boolean).join(" ").trim();
        if (!title) title = String(ent.username ?? idStr);
      }

      const last: any = d.message ?? null;
      let lastText = "";
      if (last) {
        if (last.message) lastText = String(last.message);
        else if (last.media) lastText = "[media]";
      }
      const lastAt = last?.date
        ? new Date(Number(last.date) * 1000).toISOString()
        : null;

      return {
        id: idStr, type, title,
        username: ent.username ?? null,
        phone: ent.phone ?? null,
        bot: !!ent.bot, verified: !!ent.verified,
        unread: Number(d.unreadCount ?? 0),
        lastMessageAt: lastAt,
        lastText: lastText.slice(0, 120),
      };
    });

    out.sort((a, b) => {
      if (a.unread !== b.unread) return b.unread - a.unread;
      const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
      const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
      return tb - ta;
    });

    this.chatsCache = { at: now, data: out };
    return out;
  }

  async getMessages(peerId: string, limit = 50, offsetId = 0): Promise<any[]> {
    if (!this.running) throw new Error("bot not running");
    const peer: any = /^-?\d+$/.test(peerId) ? Number(peerId) : peerId;

    const raw: any[] = await (this.client as any).getMessages(peer, {
      limit: Math.min(Math.max(limit, 1), 100),
      offsetId: offsetId || 0,
    });

    const list: any[] = (raw || []).map((m: any) => {
      const kind = m.media ? detectMessageKind(m) : (m.message ? "text" : "unknown");
      return {
        id: Number(m.id),
        date: m.date ? new Date(Number(m.date) * 1000).toISOString() : null,
        out: !!m.out,
        senderId: Number(m.senderId ?? m.fromId?.userId ?? 0),
        text: String(m.message ?? ""),
        kind,
        hasMedia: !!m.media,
        replyTo: Number(m.replyTo?.replyToMsgId ?? 0) || null,
      };
    });

    list.sort((a, b) => a.id - b.id);
    return list;
  }

  async sendText(peerId: string, text: string): Promise<{ id: number }> {
    if (!this.running) throw new Error("bot not running");
    const peer: any = /^-?\d+$/.test(peerId) ? Number(peerId) : peerId;
    const msg: any = await (this.client as any).sendMessage(peer, { message: text });
    return { id: Number(msg?.id ?? 0) };
  }

  /* ---------- sender-map ---------- */

  async addSource(source: string): Promise<boolean> {
    const exists = (this.cache.sender ?? []).some((s: any) => String(s.source) === source);
    if (exists) return false;
    await State.updateOne({ key: this.accountId },
      { $push: { sender: { source, dest: [], forwardOption: { ...DEFAULT_FORWARD_OPTION } } } });
    await this.loadState();
    return true;
  }
  async removeSource(source: string): Promise<boolean> {
    const exists = (this.cache.sender ?? []).some((s: any) => String(s.source) === source);
    if (!exists) return false;
    await State.updateOne({ key: this.accountId }, { $pull: { sender: { source } } });
    await this.loadState();
    return true;
  }
  async addDest(source: string, dest: string) {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return "no_source";
    if (entry.dest.map(String).includes(dest)) return "exists";
    await State.updateOne({ key: this.accountId, "sender.source": source },
      { $addToSet: { "sender.$.dest": dest } });
    await this.loadState();
    return "ok";
  }
  async removeDest(source: string, dest: string) {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return "no_source";
    if (!entry.dest.map(String).includes(dest)) return "not_found";
    await State.updateOne({ key: this.accountId, "sender.source": source },
      { $pull: { "sender.$.dest": dest } });
    await this.loadState();
    return "ok";
  }
  async clearDestsFor(source: string): Promise<boolean> {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return false;
    await State.updateOne({ key: this.accountId, "sender.source": source },
      { $set: { "sender.$.dest": [] } });
    await this.loadState();
    return true;
  }
  getOption(source: string): Record<ForwardKind, boolean> | null {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return null;
    const opt = entry.forwardOption ?? {};
    const merged: any = { ...DEFAULT_FORWARD_OPTION };
    for (const k of FORWARD_KINDS) if (typeof opt[k] === "boolean") merged[k] = opt[k];
    return merged as Record<ForwardKind, boolean>;
  }
  async setForwardOption(source: string, option: ForwardKind, value: boolean) {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return "no_source";
    await State.updateOne({ key: this.accountId, "sender.source": source },
      { $set: { [`sender.$.forwardOption.${option}`]: value } });
    await this.loadState();
    return "ok";
  }
  async setForwardOptions(source: string, enabled: ForwardKind[]) {
    const entry = (this.cache.sender ?? []).find((s: any) => String(s.source) === source);
    if (!entry) return "no_source";
    const newOpt: any = {};
    for (const k of FORWARD_KINDS) newOpt[k] = enabled.includes(k);
    await State.updateOne({ key: this.accountId, "sender.source": source },
      { $set: { "sender.$.forwardOption": newOpt } });
    await this.loadState();
    return "ok";
  }

  /* ---------- bio-clock ---------- */

  async fetchCurrentBio(): Promise<string> {
    try {
      const me = await this.client.getMe();
      const full: any = await this.client.invoke(new Api.users.GetFullUser({ id: me }));
      return full?.fullUser?.about ?? "";
    } catch { return ""; }
  }
  buildBioWithClock(base: string): string {
    const now = new Date();
    const time = now.toLocaleTimeString("fa-IR", {
      timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit",
    });
    const date = now.toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    const stamp = `🕒 ${time}  |  📅 ${date}`;
    let bio = base ? `${base}\n\n${stamp}` : stamp;
    if (bio.length > BIO_LIMIT) bio = bio.slice(0, BIO_LIMIT);
    return bio;
  }
  async applyBio(newBio: string): Promise<boolean> {
    try { await this.client.invoke(new Api.account.UpdateProfile({ about: newBio })); return true; }
    catch { return false; }
  }
  async tickBioClock(): Promise<void> {
    if (!this.cache?.bioClock || this.cache.bioClock !== "on") return;
    const base = this.cache.originalBio ?? "";
    const wanted = this.buildBioWithClock(base);
    const current = await this.fetchCurrentBio();
    if (current === wanted) return;
    if (await this.applyBio(wanted)) await this.patchState({ lastBioUpdate: new Date() });
  }
  async enableBioClock(): Promise<string> {
    const current = await this.fetchCurrentBio();
    await this.patchState({ bioClock: "on", originalBio: current, lastBioUpdate: new Date() });
    await this.tickBioClock();
    return current;
  }
  async disableBioClock(): Promise<void> {
    await this.patchState({ bioClock: "off" });
    const restored = this.cache.originalBio ?? "";
    if (restored) await this.applyBio(restored);
  }
  async refreshBioClock(): Promise<string> {
    const current = await this.fetchCurrentBio();
    // Strip any trailing clock marker regardless of digit system (Latin or Persian)
    const base = current.replace(/\n*🕒[^\n]*(\n[^\n]*📅[^\n]*)?$/s, "").trim();
    await this.patchState({ originalBio: base });
    await this.tickBioClock();
    return base;
  }

  /* ---------- Telegram helpers ---------- */

  async safeEdit(peer: any, id: number, text: string) {
    try { await this.client.editMessage(peer, { message: id, text }); } catch {}
  }
  async safeReply(peer: any, text: string, replyTo?: number) {
    try { await this.client.sendMessage(peer, { message: text, replyTo }); }
    catch (e) { console.error(`[${this.accountId}] sendMessage:`, e); }
  }
  async playSequence(peer: any, msgId: number, frames: string[], delay = 1000) {
    for (const f of frames) { await this.safeEdit(peer, msgId, f); await sleep(delay); }
  }
  async playSequenceTime(peer: any, msgId: number, frames: string[], delay = 1000) {
    for (const _ of frames) {
      const t = new Date().toLocaleTimeString("fa-IR", { timeZone: "Asia/Tehran" });
      await this.safeEdit(peer, msgId, t);
      await sleep(delay);
    }
  }

  /* ---------- mirror ---------- */

  async mirrorMessage(peer: any, msg: any): Promise<void> {
    const peerStr = String(peer);
    const entries = this.cache?.sender ?? [];
    const entry = entries.find((e: any) => String(e.source) === peerStr);
    if (!entry || !entry.dest?.length) return;

    const kind = detectMessageKind(msg);
    if (kind === "unknown") return;
    const opt = { ...DEFAULT_FORWARD_OPTION, ...(entry.forwardOption ?? {}) };
    if (opt[kind] !== true) return;

    for (const dest of entry.dest) {
      try {
        await this.client.forwardMessages(dest, {
          fromPeer: peer, messages: [msg.id], dropAuthor: true,
        });
      } catch (err) {
        console.error(`[${this.accountId}] mirror → ${dest}:`, (err as Error).message);
      }
    }
  }

  /* ---------- admin commands ---------- */

  async handleAdminCommand(peer: any, msgId: number, raw: string, replyTo?: number): Promise<boolean> {
    const prefix = this.getPrefix();
    const parsed = tokenizeWithPrefix(raw, prefix);
    if (!parsed) return false;
    const { token, rest } = parsed;
    const c = this.client;

    switch (token) {
      case "bot": {
        const m = rest.match(/^(on|off)$/i); if (!m) return false;
        const val = m[1].toLowerCase() as "on" | "off";
        await this.patchState({ power: val });
        await this.safeEdit(peer, msgId, `Bot Now Is ${val}`);
        return true;
      }
      case "online": {
        const m = rest.match(/^(on|off)$/i); if (!m) return false;
        const st = m[1].toLowerCase() as "on" | "off";
        await this.patchState({ online: st, lastOooReset: new Date() });
        await this.safeEdit(peer, msgId, `Online Mode Now Is ${st}`);
        return true;
      }
      case "typing": case "echo": case "markread": case "poker": {
        const m = rest.match(/^(on|off)$/i); if (!m) return false;
        const key = token;
        const val = m[1].toLowerCase() as "on" | "off";
        await this.patchState({ [key]: val });
        await this.safeEdit(peer, msgId, `${key[0].toUpperCase()}${key.slice(1)} Now Is ${val}`);
        return true;
      }
      case "setprefix": {
        const newPrefix = rest.trim();
        if (!newPrefix || newPrefix.length > 3) {
          await this.safeReply(peer, `Usage: ${prefix}setprefix <1-3 chars>`); return true;
        }
        await this.patchState({ prefix: newPrefix });
        await this.safeReply(peer, `✅ Prefix changed to "${newPrefix}"`);
        return true;
      }
      case "pushsource": {
        const src = rest.trim();
        if (!src) { await this.safeReply(peer, `Usage: ${prefix}pushSource -100xxxxxxxxxx`); return true; }
        const added = await this.addSource(src);
        await this.safeReply(peer, added ? `✅ Source added: ${src}` : `⚠️ Exists: ${src}`);
        return true;
      }
      case "pullsource": {
        const src = rest.trim();
        if (!src) { await this.safeReply(peer, `Usage: ${prefix}pullSource -100xxxxxxxxxx`); return true; }
        const removed = await this.removeSource(src);
        await this.safeReply(peer, removed ? `🗑️ Removed: ${src}` : `⚠️ Not found: ${src}`);
        return true;
      }
      case "pushdest": {
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) { await this.safeReply(peer, `Usage: ${prefix}pushDest <src> <dst>`); return true; }
        const res = await this.addDest(parts[0], parts[1]);
        await this.safeReply(peer, res === "ok" ? `✅ Added ${parts[1]}` : "⚠️ Already there / not found");
        return true;
      }
      case "pulldest": {
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) { await this.safeReply(peer, `Usage: ${prefix}pullDest <src> <dst>`); return true; }
        const res = await this.removeDest(parts[0], parts[1]);
        await this.safeReply(peer, res === "ok" ? `🗑️ Removed ${parts[1]}` : "⚠️ Not found");
        return true;
      }
      case "cleardests": {
        const src = rest.trim();
        if (!src) { await this.safeReply(peer, `Usage: ${prefix}clearDests <sourceId>`); return true; }
        const ok = await this.clearDestsFor(src);
        await this.safeReply(peer, ok ? `🧹 Cleared for ${src}` : "⚠️ Source not found");
        return true;
      }
      case "options": {
        const opt = this.getOption(rest.trim());
        if (!opt) { await this.safeReply(peer, "⚠️ Source not found"); return true; }
        const lines = FORWARD_KINDS.map((k) => `  ${opt[k] ? "✅" : "❌"}  ${k}`).join("\n");
        await this.safeReply(peer, `⚙️ forwardOption for ${rest}:\n${lines}`);
        return true;
      }
      case "pushoption": case "pulloption": {
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) { await this.safeReply(peer, `Usage: ${prefix}push/pullOption <src> <kind>`); return true; }
        const kind = parts[1].toLowerCase() as ForwardKind;
        if (!FORWARD_KINDS.includes(kind)) { await this.safeReply(peer, `⚠️ Invalid: ${parts[1]}`); return true; }
        const res = await this.setForwardOption(parts[0], kind, token === "pushoption");
        await this.safeReply(peer, res === "ok" ? `✅ ${kind} toggled` : "⚠️ Source not found");
        return true;
      }
      case "setoptions": {
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) { await this.safeReply(peer, `Usage: ${prefix}setOptions <src> text,image`); return true; }
        const requested = parts[1].split(",").map((s) => s.trim().toLowerCase())
          .filter((s): s is ForwardKind => FORWARD_KINDS.includes(s as ForwardKind));
        if (!requested.length) { await this.safeReply(peer, `⚠️ Valid: ${FORWARD_KINDS.join(",")}`); return true; }
        const res = await this.setForwardOptions(parts[0], requested);
        await this.safeReply(peer, res === "ok" ? `✅ Set for ${parts[0]}` : "⚠️ Source not found");
        return true;
      }
      case "sender": case "senders": {
        const entries = this.cache.sender ?? [];
        if (!entries.length) { await this.safeReply(peer, "sender map is empty."); return true; }
        let out = "sender map:\n";
        entries.forEach((e: any, i: number) => {
          const opt = { ...DEFAULT_FORWARD_OPTION, ...(e.forwardOption ?? {}) };
          const on = FORWARD_KINDS.filter((k) => opt[k] === true);
          out += `\n${i + 1}. source → ${e.source}\n`;
          out += e.dest.length ? e.dest.map((d: string, j: number) => `     ${j + 1}) ${d}`).join("\n") + "\n" : "     (no dest)\n";
          out += `     ✅ ${on.join(", ") || "—"}\n`;
        });
        await this.safeReply(peer, out);
        return true;
      }
      case "timebio": {
        const sub = rest.trim().toLowerCase();
        if (sub === "on") { const b = await this.enableBioClock(); await this.safeReply(peer, `✅ Enabled\nbase → ${JSON.stringify(b)}`); return true; }
        if (sub === "off") { await this.disableBioClock(); await this.safeReply(peer, "🛑 Disabled"); return true; }
        if (sub === "refresh") { const b = await this.refreshBioClock(); await this.safeReply(peer, `🔄 base → ${JSON.stringify(b)}`); return true; }
        if (sub === "status" || sub === "") { await this.safeReply(peer, `bioClock → ${this.cache.bioClock}`); return true; }
        return true;
      }
      case "flood": case "flood2": {
        const m = rest.match(/^(\d+)\s+([\s\S]+)$/); if (!m) return false;
        const count = Math.min(parseInt(m[1], 10), 50);
        const content = m[2];
        if (token === "flood2") { for (let i = 0; i < count; i++) await this.safeReply(peer, content); }
        else { await this.safeReply(peer, Array(count).fill(content).join("\n")); }
        return true;
      }
      case "upload": {
        if (!rest) return false;
        try {
          await this.safeEdit(peer, msgId, "🌵 Please Wait...");
          const res = await fetch(rest);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 50 * 1024 * 1024) { await this.safeEdit(peer, msgId, "⚠️ > 50MB"); return true; }
          const filename = decodeURIComponent(new URL(rest).pathname.split("/").pop() || "file");
          const file = new CustomFile(filename, buf.length, "", buf);
          await c.sendFile(peer, {
            file, forceDocument: true,
            caption: `🔖 ${filename}\n💡 ${(buf.length / 1024 / 1024).toFixed(1)}MB`,
          });
          await this.safeEdit(peer, msgId, "✅ Uploaded");
        } catch { await this.safeEdit(peer, msgId, "⚠️ upload failed"); }
        return true;
      }
      case "setanswer": {
        const m = rest.match(/^(.+?)\|(.+)$/); if (!m) return false;
        const key = m[1].trim(), answer = m[2].trim();
        if (this.getAnswer(key) !== undefined)
          await this.safeReply(peer, "این کلمه از قبل موجود است :/");
        else {
          await this.patchState({ [`answering.${key}`]: answer });
          await this.safeReply(peer, "اضافه شد 👌🏻");
        }
        return true;
      }
      case "delanswer": {
        if (!rest) return false;
        const key = rest.trim();
        if (this.getAnswer(key) !== undefined) {
          await State.updateOne({ key: this.accountId }, { $unset: { [`answering.${key}`]: "" } });
          await this.loadState();
          await this.safeReply(peer, "حذف شد 👌🏻");
        } else await this.safeReply(peer, "پیدا نشد :/");
        return true;
      }
      case "clean": {
        const sub = rest.toLowerCase();
        if (sub === "answers")   { await this.patchState({ answering: {} }); await this.safeReply(peer, "OK"); return true; }
        if (sub === "enemylist") { await this.patchState({ enemies: [] });   await this.safeReply(peer, "OK"); return true; }
        if (sub === "sender")    { await this.patchState({ sender: [] });    await this.safeReply(peer, "OK"); return true; }
        return false;
      }
      case "answerlist": {
        const entries = this.answersEntries();
        if (!entries.length) { await this.safeReply(peer, "پاسخی وجود ندارد!"); return true; }
        await this.safeReply(peer, entries.map(([k, v], i) => `${i + 1}: ${k} => ${v}`).join("\n"));
        return true;
      }
      case "block": case "unblock": {
        if (!replyTo) { await this.safeReply(peer, "Reply to a user."); return true; }
        const [reply] = await c.getMessages(peer, { ids: replyTo });
        const targetId = Number(reply?.senderId);
        if (!targetId) return true;
        if (token === "block") { await c.invoke(new Api.contacts.Block({ id: targetId })); await this.safeEdit(peer, msgId, "Blocked!"); }
        else { await c.invoke(new Api.contacts.Unblock({ id: targetId })); await this.safeEdit(peer, msgId, "UnBlocked!"); }
        return true;
      }
      case "setenemy": case "delenemy": {
        if (!replyTo) { await this.safeReply(peer, "Reply to a user."); return true; }
        const [reply] = await c.getMessages(peer, { ids: replyTo });
        const targetId = Number(reply?.senderId);
        if (!targetId) return true;
        if (token === "setenemy") {
          if (this.cache.enemies?.includes(targetId)) await this.safeReply(peer, "Already in list");
          else {
            await State.updateOne({ key: this.accountId }, { $addToSet: { enemies: targetId } });
            await this.loadState();
            await c.invoke(new Api.contacts.Block({ id: targetId }));
            await this.safeReply(peer, `${targetId} added`);
          }
        } else {
          if (!this.cache.enemies?.includes(targetId)) await this.safeReply(peer, "Not in list");
          else {
            await State.updateOne({ key: this.accountId }, { $pull: { enemies: targetId } });
            await this.loadState();
            await c.invoke(new Api.contacts.Unblock({ id: targetId }));
            await this.safeReply(peer, `${targetId} removed`);
          }
        }
        return true;
      }
      case "enemylist": {
        if (!this.cache.enemies?.length) { await this.safeReply(peer, "No Enemy!"); return true; }
        let out = "EnemyList:\n"; let i = 1;
        for (const id of this.cache.enemies) {
          try { const ent: any = await c.getEntity(id); out += `${i}: ${ent.firstName ?? id}\n`; }
          catch { out += `${i}: ${id}\n`; }
          i++;
        }
        await this.safeReply(peer, out);
        return true;
      }
      case "id": {
        if (replyTo) {
          const [reply] = await c.getMessages(peer, { ids: replyTo });
          await this.safeReply(peer, `YourID : \`${reply?.senderId}\``);
        } else await this.safeReply(peer, `GroupID : \`${peer}\``);
        return true;
      }
      case "info": {
        if (!rest) return false;
        try {
          const ent: any = await c.getEntity(rest);
          const full: any = await c.invoke(new Api.users.GetFullUser({ id: ent }));
          await this.safeReply(peer, `ID: ${ent.id}\nName: ${ent.firstName ?? ""}\nBio: ${full.fullUser.about ?? "—"}`);
        } catch { await this.safeReply(peer, "User not found."); }
        return true;
      }
      case "gpinfo": {
        try {
          const full: any = await c.invoke(new Api.channels.GetFullChannel({ channel: peer }));
          const chat = full.chats[0];
          await this.safeReply(peer, `ID: ${chat.id}\nTitle: ${chat.title}`);
        } catch { await this.safeReply(peer, "Only in groups."); }
        return true;
      }
      case "sessions": {
        const auths: any = await c.invoke(new Api.account.GetAuthorizations({}));
        let out = "";
        for (const a of auths.authorizations) out += `\n${a.deviceModel} | ${a.platform} | ${a.ip}\n`;
        await this.safeReply(peer, out || "No sessions.");
        return true;
      }
      case "save": {
        if (!replyTo) return false;
        const me = await c.getMe();
        await c.forwardMessages({ fromPeer: peer, toPeer: me.id, messages: [replyTo] });
        await this.safeEdit(peer, msgId, "> Saved :D");
        return true;
      }
      case "setfirstname": { if (!rest) return false; await c.invoke(new Api.account.UpdateProfile({ firstName: rest })); await this.safeEdit(peer, msgId, "Done!"); return true; }
      case "setlastname":  { if (!rest) return false; await c.invoke(new Api.account.UpdateProfile({ lastName: rest }));  await this.safeEdit(peer, msgId, "Done!"); return true; }
      case "setbio":       { if (!rest) return false; await c.invoke(new Api.account.UpdateProfile({ about: rest }));     await this.safeEdit(peer, msgId, "Done!"); return true; }
      case "setusername":  { if (!rest) return false; await c.invoke(new Api.account.UpdateUsername({ username: rest })); await this.safeEdit(peer, msgId, "Done!"); return true; }
      case "j": {
        if (!rest) return false;
        try { await c.invoke(new Api.channels.JoinChannel({ channel: rest })); await this.safeEdit(peer, msgId, "Joined!"); }
        catch { await this.safeEdit(peer, msgId, "Failed!"); }
        return true;
      }
      case "time": case "ساعت": case "تایم": { await this.playSequenceTime(peer, msgId, ["1","2","3","4","5"]); return true; }
      case "ping": case "پینگ": { await this.safeEdit(peer, msgId, "Ride :)"); return true; }

      case "fosh": case "فحش": { await this.playSequence(peer, msgId, ["ک","کص","کص ع","کص عم","کص عمت","کص عمت :)"]); return true; }
      case "fosh2": { await this.playSequence(peer, msgId, ["کیرم","به","کص","مادرت","هرجا","که","هستی"]); return true; }
      case "dost": case "دوست": { await this.playSequence(peer, msgId, ["د","دو","دوس","دوست","دوستت دارم :)"]); return true; }
      case "rel": case "رل": { await this.playSequence(peer, msgId, ["ر","رل","رل پیوی"]); return true; }
      case "zan": case "زن": { await this.playSequence(peer, msgId, ["ز","زن","زنم میشی ؟ :)"]); return true; }
      case "namal": case "نمال": { await this.playSequence(peer, msgId, ["خ","خا","خای","خایمالی نکن"]); return true; }
      case "namal2": { await this.playSequence(peer, msgId, ["خ","خا","خای","خایمالو سگ گایید"]); return true; }
      case "madar": case "مادرت": { await this.playSequence(peer, msgId, ["م","ما","ماد","مادرت","پیش به سوی مجلس ختم مادرت"]); return true; }
      case "tofang": case "تفنگ": { await this.playSequence(peer, msgId, ["(҂`_´)","<,︻╦╤─ ҉ ----💥"]); return true; }
      case "bk": case "بکیرم": { await this.playSequence(peer, msgId, ["😂😂😂","😂😂","😂"]); return true; }
      case "gharyb": case "gharyab": case "غار": { await this.playSequence(peer, msgId, ["غار یاب . . .","█████████████ 100%"]); return true; }
      case "lisyab": case "لیس": { await this.playSequence(peer, msgId, ["کص لیس یابی . . .","█████████████ 100%"]); return true; }
      case "car": case "ماشین": { await this.playSequence(peer, msgId, ["💣-------------------🏎","💥Kobs💥"]); return true; }

      case "help": case "کمک": {
        const p = prefix;
        const mem = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1);
        await this.safeReply(peer,
          `📖 راهنما (پیشوند فعلی: \`${p}\`)\n\n` +
          `کنترل: ${p}bot on|off · ${p}online on|off · ${p}ping · ${p}setprefix\n` +
          `اتو: ${p}typing · ${p}echo · ${p}markread · ${p}poker (on|off)\n` +
          `میرور: ${p}pushSource · ${p}pullSource · ${p}pushDest · ${p}pullDest · ${p}cleardests · ${p}sender\n` +
          `فیلتر: ${p}options · ${p}setOptions · ${p}pushOption · ${p}pullOption\n` +
          `پاسخ: ${p}setanswer · ${p}delanswer · ${p}answerlist\n` +
          `دشمن: ${p}setenemy · ${p}delenemy · ${p}enemylist\n` +
          `پروفایل: ${p}setfirstname · ${p}setlastname · ${p}setbio · ${p}setusername\n` +
          `دیگر: ${p}timebio · ${p}upload · ${p}flood · ${p}save · ${p}id · ${p}info · ${p}gpinfo · ${p}sessions · ${p}j\n` +
          `فان: ${p}fosh · ${p}fosh2 · ${p}dost · ${p}rel · ${p}zan · ${p}namal · ${p}madar · ${p}tofang · ${p}bk · ${p}gharyb · ${p}lisyab · ${p}car\n\n` +
          `♻️ رم مصرفی: ${mem} MB`);
        return true;
      }
    }

    if (raw.trim() === `${prefix}تاریخ شمسی`) {
      const fmt = new Intl.DateTimeFormat("fa-IR", { dateStyle: "full", timeStyle: "medium", timeZone: "Asia/Tehran" });
      await this.safeReply(peer, `📅 ${fmt.format(new Date())}`);
      return true;
    }
    if (raw.trim() === `${prefix}تاریخ میلادی`) {
      const now = new Date();
      await this.safeReply(peer, `📅 ${now.toDateString()} | ⏰ ${now.toTimeString().split(" ")[0]}`);
      return true;
    }
    return false;
  }

  /* ---------- message handler ---------- */

  async onNewMessage(event: NewMessageEvent): Promise<void> {
    const msg = event.message;
    if (!msg) return;

    const text = msg.message ?? "";
    const msgId = msg.id;
    const peer = msg.chatId;
    const fromId = Number(msg.senderId ?? 0);
    const replyTo = (msg as any).replyTo?.replyToMsgId as number | undefined;

    this.chatsCache = null;

    if (this.cache.online === "on" &&
        Date.now() - new Date(this.cache.lastOooReset).getTime() >= 30_000) {
      await this.patchState({ lastOooReset: new Date() });
      try { await this.client.invoke(new Api.account.UpdateStatus({ offline: true })); } catch {}
    }

    try { await this.mirrorMessage(peer, msg); } catch {}

    if (fromId === this.adminId) {
      try { if (await this.handleAdminCommand(peer, msgId, text, replyTo)) return; }
      catch {}
    }

    if (this.cache.power === "off") return;
    if (fromId === this.adminId) return;

    if (this.cache.typing === "on") {
      try { await this.client.invoke(new Api.messages.SetTyping({ peer, action: new Api.SendMessageTypingAction() })); } catch {}
    }
    if (this.cache.echo === "on") {
      try { await this.client.forwardMessages({ fromPeer: peer, toPeer: peer, messages: [msgId] }); } catch {}
    }
    if (this.cache.markread === "on") {
      try {
        if (Number(peer) < 0) await this.client.invoke(new Api.channels.ReadHistory({ channel: peer, maxId: msgId }));
        else await this.client.invoke(new Api.messages.ReadHistory({ peer, maxId: msgId }));
      } catch {}
    }
    if (this.cache.poker === "on" && text.includes("😐")) await this.safeReply(peer, "😐🖕🏿", msgId);
    if (this.cache.enemies?.includes(fromId)) await this.safeReply(peer, randomFohsh(), msgId);

    const ans = this.getAnswer(text);
    if (ans) await this.safeReply(peer, ans, msgId);
  }

  /* ---------- lifecycle ---------- */

  async startBot(): Promise<void> {
    if (this.running) return;
    if (this.starting) return this.starting;
    this.starting = this._startBot();
    try { await this.starting; }
    finally { this.starting = null; }
  }

  private async _startBot(): Promise<void> {
    await this.loadState();

    await this.client.start({
      phoneNumber: async () => this.phone,
      password:    async () => "",
      phoneCode:   async () => "",
      onError:     (e) => console.error(`[${this.accountId}] auth:`, e),
    });

    const me = await this.client.getMe();
    this.adminId = Number(me.id);

    const newSession = this.client.session.save() as unknown as string;
    if (newSession && newSession !== this.sessionStr) {
      this.sessionStr = newSession;
      await Account.updateOne({ _id: this.accountId },
        { $set: { session: newSession, status: "active", lastError: "" } });
    }

    this.client.addEventHandler(
      async (event: NewMessageEvent) => {
        try { await this.onNewMessage(event); }
        catch (err) { console.error(`[${this.accountId}] handler:`, err); }
      },
      new NewMessage({}),
    );

    this.intervals.push(setInterval(async () => {
      if (this.cache.online === "on" &&
          Date.now() - new Date(this.cache.lastOooReset).getTime() >= 30_000) {
        await this.patchState({ lastOooReset: new Date() });
        try { await this.client.invoke(new Api.account.UpdateStatus({ offline: true })); } catch {}
      }
    }, 5_000));

    this.intervals.push(setInterval(async () => {
      try { await this.tickBioClock(); } catch {}
    }, 60_000));

    if (this.cache.bioClock === "on") setTimeout(() => this.tickBioClock().catch(() => {}), 3_000);

    this.running = true;
    this.startedAt = Date.now();
    console.log(`[${this.accountId}] ✅ bot running (${this.adminId})`);
  }

  async stopBot(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    for (const t of this.intervals) clearInterval(t);
    this.intervals = [];
    this.chatsCache = null;
    try { await this.client.disconnect(); } catch {}
    await Account.updateOne({ _id: this.accountId }, { $set: { status: "stopped" } });
  }

  async destroy(): Promise<void> {
    await this.stopBot();
    await State.deleteOne({ key: this.accountId });
  }

  /* ---------- login flow ---------- */

  async sendCode(phone: string): Promise<{ step: string }> {
    this.phone = phone;
    this.client = this.buildClient("");
    await this.client.connect();
    const result: any = await this.client.invoke(new Api.auth.SendCode({
      phoneNumber: phone, apiId: API_ID, apiHash: API_HASH,
      settings: new Api.CodeSettings({}),
    }));
    this.phoneCodeHash = result.phoneCodeHash;
    this.loginStep = "code";
    await Account.updateOne({ _id: this.accountId }, { $set: { status: "code" } });
    return { step: "code" };
  }

  async submitCode(code: string): Promise<{ step: string }> {
    try {
      await this.client.invoke(new Api.auth.SignIn({
        phoneNumber: this.phone, phoneCodeHash: this.phoneCodeHash, phoneCode: code,
      }));
    } catch (err: any) {
      const errMsg: string = err?.errorMessage ?? err?.message ?? String(err);
      if (errMsg.includes("SESSION_PASSWORD_NEEDED")) {
        this.loginStep = "password";
        await Account.updateOne({ _id: this.accountId }, { $set: { status: "password" } });
        return { step: "password" };
      }
      this.loginError = errMsg;
      await Account.updateOne({ _id: this.accountId }, { $set: { status: "error", lastError: errMsg } });
      throw new Error(errMsg);
    }
    return await this.finishLogin();
  }

  async submitPassword(password: string): Promise<{ step: string }> {
    const { computeCheck } = await import("teleproto/Password");
    const pwd: any = await this.client.invoke(new Api.account.GetPassword());
    const pwdCheck = await computeCheck(pwd, password);
    try {
      await this.client.invoke(new Api.auth.CheckPassword({ password: pwdCheck }));
    } catch (err: any) {
      const errMsg: string = err?.errorMessage ?? err?.message ?? String(err);
      this.loginError = errMsg;
      await Account.updateOne({ _id: this.accountId }, { $set: { status: "error", lastError: errMsg } });
      throw new Error(errMsg);
    }
    return await this.finishLogin();
  }

  private async finishLogin(): Promise<{ step: string }> {
    const session = this.client.session.save() as unknown as string;
    this.sessionStr = session;
    this.loginStep = "done";
    const me = await this.client.getMe();
    this.adminId = Number(me.id);
    await Account.updateOne({ _id: this.accountId },
      { $set: { session, status: "active", lastError: "" } });
    try { await this.client.disconnect(); } catch {}
    this.client = this.buildClient(session);
    if (!this.running && !this.starting) {
      this.startBot().catch((err) => console.error(`[${this.accountId}] auto-start:`, err));
    }
    return { step: "done" };
  }
}

/* =================================================================== */
/*  🌐 Runtime registry                                                */
/* =================================================================== */

const runtimes = new Map<string, BotRuntime>();

async function createRuntime(accountId: string, phone: string, session: string): Promise<BotRuntime> {
  const existing = runtimes.get(accountId);
  if (existing) return existing;
  const rt = new BotRuntime(accountId, phone, session);
  runtimes.set(accountId, rt);
  return rt;
}
function getRuntime(accountId: string): BotRuntime | undefined {
  return runtimes.get(accountId);
}

/* =================================================================== */
/*  🌐 Hono app + middleware                                           */
/* =================================================================== */

const app = new Hono();

async function requireAuth(c: Context, next: Next) {
  const token = getCookie(c, "sb_session");
  const sess = verifySession(token);
  if (!sess) {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "unauthorized" }, 401);
    return c.redirect("/login");
  }
  c.set("user", sess.user);
  c.set("role", sess.role);
  await next();
}

async function requireAdmin(c: Context, next: Next) {
  const role = c.get("role") as Role | undefined;
  if (role !== "admin") return c.json({ error: "forbidden" }, 403);
  await next();
}

/** Allow the admin OR the signer who created this account. */
async function requireAccountAccess(c: Context, next: Next) {
  const role = c.get("role") as Role;
  const user = c.get("user") as string;
  if (role === "admin") return await next();

  const id = c.req.param("id");
  const acc = await Account.findById(id).lean();
  if (!acc) return c.json({ error: "account not found" }, 404);
  if ((acc as any).createdBy !== user) return c.json({ error: "forbidden" }, 403);
  return await next();
}

/* ---------- Public ---------- */

app.get("/login", (c: Context) => c.html(LOGIN_HTML));

app.post("/login", async (c: Context) => {
  const body = await c.req.parseBody().catch(() => ({} as any));
  const user = String(body.username ?? "");
  const pass = String(body.password ?? "");
  const found = findUser(user, pass);
  if (!found) return c.redirect("/login?e=1");
  setCookie(c, "sb_session", signSession(found.username, found.role), {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_TTL_MS / 1000,
  });
  return c.redirect("/");
});

app.get("/logout", (c: Context) => {
  deleteCookie(c, "sb_session", { path: "/" });
  return c.redirect("/login");
});

app.get("/health", (c: Context) => c.json({ ok: true, accounts: runtimes.size }));

/* ---------- Auth-gated ---------- */

app.use("/", requireAuth);
app.use("/api/*", requireAuth);

app.get("/", (c: Context) => {
  const role = c.get("role") as Role;
  return c.html(role === "admin" ? DASHBOARD_ADMIN_HTML : DASHBOARD_SIGNER_HTML);
});

app.get("/api/me", (c: Context) => {
  return c.json({ username: c.get("user"), role: c.get("role") });
});

/* ---------- Admin: accounts list ---------- */
app.get("/api/accounts", requireAdmin, async (c: Context) => {
  const accounts = await Account.find().sort({ createdAt: 1 }).lean();
  return c.json(accounts.map((a: any) => {
    const rt = getRuntime(a._id.toString());
    return {
      id: a._id.toString(),
      name: a.name,
      phone: a.phone,
      status: rt?.running ? "running" : a.status,
      adminId: rt?.adminId ?? 0,
      prefix: rt?.cache?.prefix ?? DEFAULT_PREFIX,
      startedAt: rt?.startedAt ?? 0,
      createdBy: a.createdBy ?? "",
      lastError: a.lastError,
      createdAt: a.createdAt,
    };
  }));
});

/* ---------- Signer: only own accounts ---------- */
app.get("/api/my-accounts", async (c: Context) => {
  const user = c.get("user") as string;
  const accounts = await Account.find({ createdBy: user }).sort({ createdAt: 1 }).lean();
  return c.json(accounts.map((a: any) => {
    const rt = getRuntime(a._id.toString());
    return {
      id: a._id.toString(),
      name: a.name,
      phone: a.phone,
      status: rt?.running ? "running" : a.status,
      createdBy: a.createdBy ?? "",
      lastError: a.lastError,
      createdAt: a.createdAt,
    };
  }));
});

/* ---------- Create account (both roles) ---------- */
app.post("/api/accounts", async (c: Context) => {
  const user = c.get("user") as string;
  const role = c.get("role") as Role;

  const body = await c.req.json().catch(() => ({}));
  const phone = String(body.phone ?? "").trim();
  const name = String(body.name ?? "My Account").trim();
  if (!phone) return c.json({ error: "phone is required" }, 400);

  let acc = await Account.findOne({ phone });
  if (!acc) {
    acc = await Account.create({ phone, name, status: "pending", createdBy: user });
  } else {
    if (role !== "admin" && acc.createdBy !== user) {
      return c.json({ error: "phone already registered by another user" }, 409);
    }
    await Account.updateOne({ _id: acc._id }, { $set: { name } });
  }

  const rt = await createRuntime(acc._id.toString(), phone, acc.session ?? "");
  try {
    const res = await rt.sendCode(phone);
    return c.json({ id: acc._id.toString(), step: res.step });
  } catch (err: any) {
    return c.json({ id: acc._id.toString(), error: err?.message ?? String(err) }, 500);
  }
});

/* ---------- Sign-in flow (both roles, own account only) ---------- */

app.post("/api/accounts/:id/code", requireAccountAccess, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  const body = await c.req.json().catch(() => ({}));
  const code = String(body.code ?? "").trim();
  if (!code) return c.json({ error: "code required" }, 400);
  try { return c.json(await rt.submitCode(code)); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 400); }
});

app.post("/api/accounts/:id/password", requireAccountAccess, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  const body = await c.req.json().catch(() => ({}));
  const password = String(body.password ?? "");
  if (!password) return c.json({ error: "password required" }, 400);
  try { return c.json(await rt.submitPassword(password)); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 400); }
});

/* ---------- Admin-only: start / stop / delete / state / chats / cmd ---------- */

app.post("/api/accounts/:id/start", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  try { await rt.startBot(); return c.json({ ok: true }); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 500); }
});

app.post("/api/accounts/:id/stop", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  await rt.stopBot();
  return c.json({ ok: true });
});

app.delete("/api/accounts/:id", requireAdmin, async (c: Context) => {
  const id = c.req.param("id");
  const rt = getRuntime(id);
  if (rt) { await rt.destroy(); runtimes.delete(id); }
  await Account.deleteOne({ _id: id });
  return c.json({ ok: true });
});

app.get("/api/accounts/:id/state", requireAdmin, async (c: Context) => {
  const id = c.req.param("id");
  const rt = getRuntime(id);
  if (rt) { await rt.loadState(); return c.json(rt.cache); }
  const doc = await State.findOne({ key: id }).lean();
  return c.json(doc ?? {});
});

app.post("/api/accounts/:id/state", requireAdmin, async (c: Context) => {
  const id = c.req.param("id");
  const rt = getRuntime(id);
  const body = await c.req.json().catch(() => ({}));
  if (rt) { await rt.patchState(body); return c.json(rt.cache); }
  const doc = await State.findOneAndUpdate({ key: id }, { $set: body }, { new: true, upsert: true }).lean();
  return c.json(doc);
});

app.get("/api/accounts/:id/chats", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  if (!rt.running) return c.json({ error: "bot not running" }, 400);
  const force = c.req.query("force") === "1";
  try { const chats = await rt.listChats(force); return c.json({ count: chats.length, chats }); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 500); }
});

app.get("/api/accounts/:id/chats/:peerId/messages", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  if (!rt.running) return c.json({ error: "bot not running" }, 400);
  const peerId = c.req.param("peerId");
  const limit = Number(c.req.query("limit") ?? 50);
  const offsetId = Number(c.req.query("offsetId") ?? 0);
  try { const messages = await rt.getMessages(peerId, limit, offsetId); return c.json({ count: messages.length, messages }); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 500); }
});

app.post("/api/accounts/:id/chats/:peerId/send", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt) return c.json({ error: "runtime not found" }, 404);
  if (!rt.running) return c.json({ error: "bot not running" }, 400);
  const peerId = c.req.param("peerId");
  const body = await c.req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text) return c.json({ error: "text required" }, 400);
  try { const r = await rt.sendText(peerId, text); return c.json({ ok: true, messageId: r.id }); }
  catch (err: any) { return c.json({ error: err?.message ?? String(err) }, 500); }
});

app.post("/api/accounts/:id/cmd", requireAdmin, async (c: Context) => {
  const rt = getRuntime(c.req.param("id"));
  if (!rt || !rt.running) return c.json({ error: "bot not running" }, 400);
  const body = await c.req.json().catch(() => ({}));
  const cmd = String(body.cmd ?? "").trim();
  if (!cmd) return c.json({ error: "cmd required" }, 400);
  try {
    const me = await rt.client.getMe();
    await rt.client.sendMessage(me.id, { message: cmd });
    return c.json({ ok: true, sent: cmd });
  } catch (err: any) {
    return c.json({ error: err?.message ?? String(err) }, 500);
  }
});

/* =================================================================== */
/*  🔑 Login page                                                      */
/* =================================================================== */

const LOGIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Login — Telegram Self-Bot</title>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>
:root{--bg:#0e1116;--card:#161b22;--border:#30363d;--fg:#e6edf3;--muted:#8b949e;--acc:#58a6ff;--err:#f85149}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
.card{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:28px;width:100%;max-width:360px}
h1{margin:0 0 20px;font-size:20px;text-align:center}
label{display:block;margin-bottom:6px;font-size:13px;color:var(--muted)}
input{width:100%;padding:10px 12px;background:#0d1117;border:1px solid var(--border);border-radius:6px;color:var(--fg);font-size:14px;margin-bottom:14px}
input:focus{outline:none;border-color:var(--acc)}
button{width:100%;padding:11px;background:var(--acc);color:#fff;border:0;border-radius:6px;font-size:14px;font-weight:600;cursor:pointer}
button:hover{opacity:.9}
.err{color:var(--err);font-size:13px;text-align:center;margin-bottom:12px}
</style>
</head>
<body>
<form class="card" method="post" action="/login">
  <h1>🤖 Telegram Self-Bot</h1>
  <div class="err" id="err" style="display:none">Invalid credentials</div>
  <label>Username</label>
  <input name="username" required autofocus/>
  <label>Password</label>
  <input name="password" type="password" required/>
  <button type="submit">Log in</button>
</form>
<script>
if (new URLSearchParams(location.search).get('e')) document.getElementById('err').style.display='block';
</script>
</body>
</html>`;

/* =================================================================== */
/*  📄 Shared CSS                                                      */
/* =================================================================== */

const BASE_CSS = `
  :root{--bg:#0e1116;--card:#161b22;--border:#30363d;--fg:#e6edf3;--muted:#8b949e;--acc:#58a6ff;--ok:#3fb950;--err:#f85149;--warn:#d29922}
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);padding:24px}
  header{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}
  h1{margin:0;font-size:22px}
  h2{font-size:16px;color:var(--muted);font-weight:500;margin:0 0 16px}
  h3{margin:0 0 12px;font-size:15px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:20px;margin-bottom:20px}
  .row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}
  .row>div{flex:1;min-width:160px}
  label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
  input,textarea,select{width:100%;padding:9px 12px;background:#0d1117;border:1px solid var(--border);border-radius:6px;color:var(--fg);font-size:13px;font-family:inherit}
  input:focus,textarea:focus{outline:none;border-color:var(--acc)}
  button,.btn{padding:9px 16px;background:var(--acc);color:#fff;border:0;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-block}
  button:hover,.btn:hover{opacity:.9}
  button.sec{background:#21262d;border:1px solid var(--border);color:var(--fg)}
  button.danger{background:#da3633}
  button:disabled{opacity:.5;cursor:not-allowed}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--border);vertical-align:middle}
  th{color:var(--muted);font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.5px}
  tbody tr:hover{background:#1c2128;cursor:pointer}
  .badge{display:inline-block;padding:3px 8px;border-radius:10px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.5px}
  .s-pending{background:#8b949e22;color:var(--muted)}
  .s-code{background:#d2992222;color:var(--warn)}
  .s-password{background:#d2992222;color:var(--warn)}
  .s-active{background:#3fb95022;color:var(--ok)}
  .s-running{background:#3fb95022;color:var(--ok)}
  .s-error{background:#f8514922;color:var(--err)}
  .s-stopped{background:#8b949e22;color:var(--muted)}
  .pfx{background:#0d1117;padding:2px 8px;border-radius:4px;font-family:ui-monospace,monospace;font-size:12px;border:1px solid var(--border)}
  .t-user{background:#58a6ff22;color:var(--acc)}
  .t-group{background:#3fb95022;color:var(--ok)}
  .t-channel{background:#d2992222;color:var(--warn)}
  .t-unknown{background:#8b949e22;color:var(--muted)}
  .role{background:#8b949e22;color:var(--muted);font-size:11px;padding:3px 8px;border-radius:10px;text-transform:uppercase;letter-spacing:.5px;margin-left:8px}
  .role.admin{background:#1f6feb22;color:var(--acc)}
  .role.signer{background:#d2992222;color:var(--warn)}
  .actions button{margin-right:6px}
  pre{background:#0d1117;padding:12px;border-radius:6px;overflow:auto;font-size:12px;max-height:400px}
  .log{color:var(--muted);font-size:13px;margin-top:8px}
  .ok{color:var(--ok)}
  .err{color:var(--err)}
  .chats-toolbar{display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap}
  .tab{background:transparent;border:1px solid var(--border);color:var(--fg);padding:6px 12px;border-radius:6px;font-size:12px;cursor:pointer}
  .tab.active{background:var(--acc);border-color:var(--acc);color:#fff}
  .chats-toolbar input{flex:1;min-width:200px}
  .chat-list{max-height:500px;overflow-y:auto}
  .chat-row{display:grid;grid-template-columns:70px 1fr 140px 140px;gap:10px;padding:10px 8px;border-bottom:1px solid var(--border);align-items:center;cursor:pointer}
  .chat-row:hover{background:#1c2128}
  .chat-title{font-weight:600;font-size:13px}
  .chat-sub{font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .chat-time{font-size:11px;color:var(--muted);text-align:right}
  .chat-id{font-family:ui-monospace,monospace;font-size:11px;color:var(--muted)}
  .chat-unread{background:var(--acc);color:#fff;padding:1px 6px;border-radius:8px;font-size:10px;margin-left:4px}
  .spinner{color:var(--muted);padding:16px;text-align:center}
  .empty{color:var(--muted);padding:24px;text-align:center}
  .detail-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:8px}
  .detail-title{font-weight:600;font-size:16px}
  .detail-sub{font-size:12px;color:var(--muted);margin-top:2px}
  .msg-list{max-height:480px;overflow-y:auto;background:#0d1117;border-radius:6px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .msg{max-width:75%;padding:8px 12px;border-radius:10px;font-size:13px;word-wrap:break-word}
  .msg-in{background:#21262d;align-self:flex-start}
  .msg-out{background:#1f6feb;align-self:flex-end}
  .msg-meta{font-size:10px;color:#8b949e;margin-top:4px}
  .msg-kind{display:inline-block;background:#8b949e33;color:var(--muted);padding:1px 6px;border-radius:8px;font-size:10px;margin-right:6px}
  .msg-media{color:var(--muted);font-style:italic}
  .send-bar{display:flex;gap:8px;margin-top:12px;align-items:flex-end}
  .send-bar textarea{flex:1;min-height:44px;max-height:160px;overflow:auto}
  .send-bar button{height:44px;padding:0 18px}
`;

/* =================================================================== */
/*  📊 Admin dashboard                                                 */
/* =================================================================== */

const DASHBOARD_ADMIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Admin — Telegram Self-Bot</title>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>${BASE_CSS}</style>
</head>
<body>
<header>
  <h1>🤖 Telegram Self-Bot <span class="role admin">admin</span></h1>
  <a class="btn" href="/logout">Logout</a>
</header>
<h2>Full control panel</h2>

<div class="card">
  <h3>➕ Add account</h3>
  <div class="row">
    <div><label>Name</label><input id="accName" placeholder="Main"/></div>
    <div><label>Phone (intl)</label><input id="accPhone" placeholder="+989121234567"/></div>
    <button id="addBtn">Send code</button>
  </div>
  <div id="addLog" class="log"></div>
</div>

<div class="card">
  <h3>📇 Accounts</h3>
  <table id="accTable">
    <thead><tr><th>Name</th><th>Phone</th><th>Status</th><th>Owner</th><th>Prefix</th><th>Admin ID</th><th>Actions</th></tr></thead>
    <tbody></tbody>
  </table>
</div>

<div class="card">
  <h3>🛰️ Command console</h3>
  <div id="selInfo" class="log">Select an account (click its row) first.</div>
  <div class="row" style="margin-top:8px">
    <div style="flex:3"><label>Command</label><input id="cmdInput" placeholder="$help"/></div>
    <button id="cmdBtn">Send</button>
  </div>
</div>

<div class="card">
  <h3>🧾 State (raw)</h3>
  <pre id="stateOut">—</pre>
</div>

<div class="card" id="chatsCard" style="display:none">
  <h3>💬 Chats &nbsp;<span id="chatsCount" style="color:var(--muted);font-weight:500;font-size:13px"></span></h3>

  <div id="chatsListView">
    <div class="chats-toolbar">
      <button class="tab active" data-filter="all">All</button>
      <button class="tab" data-filter="user">Users</button>
      <button class="tab" data-filter="group">Groups</button>
      <button class="tab" data-filter="channel">Channels</button>
      <input id="chatsSearch" placeholder="Search title / id / username…"/>
      <button class="sec" id="chatsRefresh">↻ Refresh</button>
    </div>
    <div class="chat-list" id="chatList"><div class="empty">Click an account row → Chats.</div></div>
  </div>

  <div id="chatDetailView" style="display:none">
    <div class="detail-header">
      <div>
        <div class="detail-title" id="detailTitle"></div>
        <div class="detail-sub" id="detailSub"></div>
      </div>
      <div>
        <button class="sec" id="backToList">← Back</button>
        <button class="sec" id="reloadMsgs">↻ Reload</button>
      </div>
    </div>
    <div class="msg-list" id="msgList"><div class="spinner">Loading…</div></div>
    <div class="send-bar">
      <textarea id="sendText" placeholder="Type a message…  (Ctrl+Enter to send)"></textarea>
      <button id="sendBtn">Send</button>
    </div>
  </div>
</div>

<script>
let selectedId = null;
let selectedPrefix = '$';
let allChats = [];
let chatsFilter = 'all';
let chatsQuery = '';
let currentPeerId = null;
let currentPeerTitle = '';
let pollMsgsTimer = null;

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}
function escapeHtml(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}
function fmtTime(iso){ if(!iso) return '—'; try{ return new Date(iso).toLocaleString(); }catch{ return '—'; } }

async function refresh() {
  const list = await api('/api/accounts');
  const tb = document.querySelector('#accTable tbody');
  tb.innerHTML = '';
  for (const a of list) {
    const tr = document.createElement('tr');
    tr.innerHTML = \`
      <td>\${escapeHtml(a.name)}</td>
      <td>\${escapeHtml(a.phone)}</td>
      <td><span class="badge s-\${a.status}">\${a.status}</span></td>
      <td>\${escapeHtml(a.createdBy||'—')}</td>
      <td><span class="pfx">\${escapeHtml(a.prefix || '$')}</span></td>
      <td>\${a.adminId || '—'}</td>
      <td class="actions">
        \${a.status === 'running'
          ? \`<button class="sec" onclick="stop('\${a.id}')">Stop</button>\`
          : \`<button onclick="start('\${a.id}')">Start</button>\`}
        \${a.status === 'running' ? \`<button class="sec" onclick="viewChats('\${a.id}','\${escapeHtml(a.prefix||'$')}')">Chats</button>\` : ''}
        <button class="danger" onclick="del('\${a.id}')">Del</button>
      </td>\`;
    tr.addEventListener('click', (e) => { if (e.target.tagName !== 'BUTTON') viewState(a.id, a.prefix || '$'); });
    tb.appendChild(tr);
  }
}

async function addAccount() {
  const name = document.getElementById('accName').value;
  const phone = document.getElementById('accPhone').value;
  const log = document.getElementById('addLog');
  log.textContent = 'Sending code...';
  try {
    const r = await api('/api/accounts', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({name, phone}) });
    log.innerHTML = '<span class="ok">Code sent.</span>';
    selectedId = r.id;
    await refresh();
    setTimeout(() => askCode(r.id), 300);
  } catch (e) { log.innerHTML = '<span class="err">'+escapeHtml(e.message)+'</span>'; }
}
async function askCode(id) {
  const code = prompt('Enter SMS code:'); if (!code) return;
  try {
    const r = await api('/api/accounts/'+id+'/code', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({code}) });
    if (r.step === 'password') { alert('2FA required.'); askPass(id); } else if (r.step === 'done') alert('Login complete!');
    await refresh();
  } catch (e) { alert('Error: '+e.message); }
}
async function askPass(id) {
  const pwd = prompt('Enter 2FA password:'); if (!pwd) return;
  try { await api('/api/accounts/'+id+'/password', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({password:pwd}) });
        alert('Login complete!'); await refresh(); }
  catch (e) { alert('Error: '+e.message); }
}
async function start(id) { try { await api('/api/accounts/'+id+'/start', {method:'POST'}); await refresh(); } catch(e){alert(e.message);} }
async function stop(id)  { try { await api('/api/accounts/'+id+'/stop',  {method:'POST'}); await refresh(); } catch(e){alert(e.message);} }
async function del(id)   { if (!confirm('Delete account?')) return;
  try { await api('/api/accounts/'+id, {method:'DELETE'}); if (selectedId===id) { selectedId=null; document.getElementById('chatsCard').style.display='none'; } await refresh(); } catch(e){alert(e.message);} }

async function viewState(id, prefix) {
  selectedId = id;
  if (prefix) selectedPrefix = prefix;
  const s = await api('/api/accounts/'+id+'/state');
  document.getElementById('selInfo').innerHTML = 'Account: <b>'+escapeHtml(id)+'</b> — prefix <span class="pfx">'+escapeHtml(s.prefix||'$')+'</span>';
  document.getElementById('stateOut').textContent = JSON.stringify(s, null, 2);
}

/* ---------- Chats list ---------- */

async function viewChats(id, prefix) {
  selectedId = id;
  if (prefix) selectedPrefix = prefix;
  document.getElementById('chatsCard').style.display = 'block';
  document.getElementById('chatsCount').textContent = '';
  closeDetail();
  document.getElementById('chatsListView').style.display = 'block';
  await loadChats(false);
}
async function loadChats(force) {
  if (!selectedId) return;
  document.getElementById('chatList').innerHTML = '<div class="spinner">Loading…</div>';
  try {
    const r = await api('/api/accounts/'+selectedId+'/chats'+(force?'?force=1':''));
    allChats = r.chats || [];
    document.getElementById('chatsCount').textContent = '('+allChats.length+' total)';
    renderChats();
  } catch (e) { document.getElementById('chatList').innerHTML = '<div class="empty err">'+escapeHtml(e.message)+'</div>'; }
}
function renderChats() {
  const list = document.getElementById('chatList');
  const q = chatsQuery.toLowerCase().trim();
  const filtered = allChats.filter(c => {
    if (chatsFilter !== 'all' && c.type !== chatsFilter) return false;
    if (!q) return true;
    return (String(c.title||'').toLowerCase().includes(q))
      || (String(c.id||'').includes(q))
      || (String(c.username||'').toLowerCase().includes(q));
  });
  if (!filtered.length) { list.innerHTML = '<div class="empty">No chats match.</div>'; return; }
  list.innerHTML = filtered.map(c => {
    const u = c.unread > 0 ? '<span class="chat-unread">'+c.unread+'</span>' : '';
    const un = c.username ? '@'+escapeHtml(c.username) : '';
    return \`<div class="chat-row" onclick="openChat('\${escapeHtml(c.id)}','\${escapeHtml(c.title||'')}','\${escapeHtml(c.type||'')}')">
      <div><span class="badge t-\${c.type}">\${c.type}</span></div>
      <div><div class="chat-title">\${escapeHtml(c.title||'')} \${u}</div><div class="chat-sub">\${escapeHtml(c.lastText||'')}</div></div>
      <div class="chat-time">\${fmtTime(c.lastMessageAt)}</div>
      <div class="chat-id">\${escapeHtml(c.id)}\${un?'<br>'+un:''}</div>
    </div>\`;
  }).join('');
}

/* ---------- Chat detail ---------- */

function openChat(peerId, title, type) {
  currentPeerId = peerId; currentPeerTitle = title || peerId;
  document.getElementById('chatsListView').style.display = 'none';
  document.getElementById('chatDetailView').style.display = 'block';
  document.getElementById('detailTitle').textContent = currentPeerTitle;
  document.getElementById('detailSub').innerHTML = '<span class="chat-id">'+escapeHtml(peerId)+'</span> — '+escapeHtml(type||'');
  loadMessages(true);
  if (pollMsgsTimer) clearInterval(pollMsgsTimer);
  pollMsgsTimer = setInterval(() => { if (currentPeerId) loadMessages(false); }, 8000);
}
function closeDetail() {
  if (pollMsgsTimer) { clearInterval(pollMsgsTimer); pollMsgsTimer = null; }
  currentPeerId = null;
  document.getElementById('chatDetailView').style.display = 'none';
  document.getElementById('chatsListView').style.display = 'block';
}
async function loadMessages(scrollBottom = true) {
  if (!selectedId || !currentPeerId) return;
  const box = document.getElementById('msgList');
  try {
    const r = await api('/api/accounts/'+selectedId+'/chats/'+encodeURIComponent(currentPeerId)+'/messages?limit=50');
    const msgs = r.messages || [];
    if (!msgs.length) { box.innerHTML = '<div class="empty">No messages.</div>'; return; }
    box.innerHTML = msgs.map(m => {
      const cls = m.out ? 'msg-out' : 'msg-in';
      const kind = m.hasMedia ? '<span class="msg-kind">'+escapeHtml(m.kind)+'</span>' : '';
      const txt  = m.text ? escapeHtml(m.text) : (m.hasMedia ? '<span class="msg-media">['+escapeHtml(m.kind)+']</span>' : '');
      return \`<div class="msg \${cls}">\${kind}\${txt}<div class="msg-meta">\${fmtTime(m.date)} · #\${m.id}</div></div>\`;
    }).join('');
    if (scrollBottom) box.scrollTop = box.scrollHeight;
  } catch (e) { box.innerHTML = '<div class="empty err">'+escapeHtml(e.message)+'</div>'; }
}

async function sendMessage() {
  if (!currentPeerId || !selectedId) return;
  const inp = document.getElementById('sendText');
  const text = inp.value.trim(); if (!text) return;
  const btn = document.getElementById('sendBtn'); btn.disabled = true; btn.textContent = '…';
  try {
    await api('/api/accounts/'+selectedId+'/chats/'+encodeURIComponent(currentPeerId)+'/send', {
      method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({text}) });
    inp.value = ''; await loadMessages(true);
  } catch (e) { alert('Error: '+e.message); }
  finally { btn.disabled = false; btn.textContent = 'Send'; }
}

/* ---------- Wiring ---------- */

document.querySelectorAll('.tab[data-filter]').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab[data-filter]').forEach(b => b.classList.remove('active'));
  btn.classList.add('active'); chatsFilter = btn.getAttribute('data-filter'); renderChats();
}));
document.getElementById('chatsSearch').addEventListener('input', (e) => { chatsQuery = e.target.value; renderChats(); });
document.getElementById('chatsRefresh').addEventListener('click', () => loadChats(true));
document.getElementById('backToList').addEventListener('click', closeDetail);
document.getElementById('reloadMsgs').addEventListener('click', () => loadMessages(false));
document.getElementById('sendBtn').addEventListener('click', sendMessage);
document.getElementById('sendText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); } });
document.getElementById('addBtn').addEventListener('click', addAccount);
document.getElementById('cmdBtn').addEventListener('click', async () => {
  if (!selectedId) return alert('Select an account first.');
  const inp = document.getElementById('cmdInput');
  const cmd = inp.value.trim(); if (!cmd) return;
  try {
    const r = await api('/api/accounts/'+selectedId+'/cmd', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({cmd})});
    alert('Sent: '+r.sent); inp.value = '';
  } catch (e) { alert('Error: '+e.message); }
});

refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;

/* =================================================================== */
/*  📊 Signer dashboard (limited)                                      */
/* =================================================================== */

const DASHBOARD_SIGNER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Signer — Telegram Self-Bot</title>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>${BASE_CSS}</style>
</head>
<body>
<header>
  <h1>🤖 Telegram Self-Bot <span class="role signer">signer</span></h1>
  <a class="btn" href="/logout">Logout</a>
</header>
<h2>Add and sign in accounts only</h2>

<div class="card">
  <h3>➕ Add account</h3>
  <div class="row">
    <div><label>Name</label><input id="accName" placeholder="Main"/></div>
    <div><label>Phone (intl)</label><input id="accPhone" placeholder="+989121234567"/></div>
    <button id="addBtn">Send code</button>
  </div>
  <div id="addLog" class="log"></div>
  <div class="log" style="margin-top:8px">
    ℹ️ You can only see and sign in the accounts <b>you</b> create.
  </div>
</div>

<div class="card">
  <h3>📇 My accounts</h3>
  <table id="accTable">
    <thead><tr><th>Name</th><th>Phone</th><th>Status</th><th>Actions</th></tr></thead>
    <tbody></tbody>
  </table>
</div>

<script>
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
  const j = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(j.error || ('HTTP '+r.status));
  return j;
}
function escapeHtml(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));}

async function refresh() {
  const list = await api('/api/my-accounts');
  const tb = document.querySelector('#accTable tbody');
  tb.innerHTML = '';
  if (!list.length) {
    tb.innerHTML = '<tr><td colspan="4" class="empty">No accounts yet — add one above.</td></tr>';
    return;
  }
  for (const a of list) {
    const tr = document.createElement('tr');
    tr.innerHTML = \`
      <td>\${escapeHtml(a.name)}</td>
      <td>\${escapeHtml(a.phone)}</td>
      <td><span class="badge s-\${a.status}">\${a.status}</span></td>
      <td class="actions">
        \${(a.status === 'code') ? \`<button onclick="askCode('\${a.id}')">Enter code</button>\` : ''}
        \${(a.status === 'password') ? \`<button onclick="askPass('\${a.id}')">Enter 2FA</button>\` : ''}
        \${(a.status === 'pending') ? \`<button class="sec" onclick="askCode('\${a.id}')">Code</button>\` : ''}
        \${(a.status === 'active' || a.status === 'running') ? '<span class="ok">✔ Signed in</span>' : ''}
        \${(a.status === 'error') ? '<span class="err">'+escapeHtml(a.lastError||'error')+'</span>' : ''}
      </td>\`;
    tb.appendChild(tr);
  }
}

async function addAccount() {
  const name = document.getElementById('accName').value;
  const phone = document.getElementById('accPhone').value;
  const log = document.getElementById('addLog');
  log.textContent = 'Sending code...';
  try {
    const r = await api('/api/accounts', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({name, phone}) });
    log.innerHTML = '<span class="ok">Code sent to '+escapeHtml(phone)+'.</span>';
    await refresh();
    setTimeout(() => askCode(r.id), 300);
  } catch (e) { log.innerHTML = '<span class="err">'+escapeHtml(e.message)+'</span>'; }
}
async function askCode(id) {
  const code = prompt('Enter SMS code:'); if (!code) return;
  try {
    const r = await api('/api/accounts/'+id+'/code', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({code}) });
    if (r.step === 'password') { alert('2FA password required.'); askPass(id); }
    else if (r.step === 'done') alert('Login complete ✔');
    await refresh();
  } catch (e) { alert('Error: '+e.message); }
}
async function askPass(id) {
  const pwd = prompt('Enter 2FA password:'); if (!pwd) return;
  try { await api('/api/accounts/'+id+'/password', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({password:pwd}) });
        alert('Login complete ✔'); await refresh(); }
  catch (e) { alert('Error: '+e.message); }
}

document.getElementById('addBtn').addEventListener('click', addAccount);
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;

/* =================================================================== */
/*  🚀 Bootstrap                                                       */
/* =================================================================== */

async function main(): Promise<void> {
  await mongoose.connect(MONGO_URI);

  // Auto-start every account that already has a session
  const active = await Account.find({ status: { $in: ["active", "stopped"] } });
  for (const acc of active) {
    try {
      const rt = await createRuntime(acc._id.toString(), acc.phone, acc.session ?? "");
      await rt.startBot();
    } catch (err) {
      console.error(`[${acc._id}] auto-start failed:`, err);
    }
  }

  // Keep-alive pinger (harmless on a real host; useful on Render/Fly)
  setInterval(async () => {
    try {
      const d1 = await fetch("https://telegram-selfbot-vwwa.onrender.com/");
      const d2 = await fetch(`https://telegram-selfbot-vwwa.onrender.com:${PORT}`);
      log(d1.status, d2.status);
    } catch {}
  }, 60_000);

  console.log(`🌐 Panel  → http://localhost:${PORT}`);
  console.log(`👤 Admin  : ${USERS[0].username}`);
  console.log(`👤 Signer : ${USERS[1].username}`);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});