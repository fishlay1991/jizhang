"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

type ItemCategory = "食材" | "日用" | "其他";
type ItemStatus = "active" | "finished";
type UsePlan = "unknown" | "known";
type BillMode = "postpaid" | "prepaid";
type View = "today" | "items" | "ledger";
type LedgerTab = "records" | "settled" | "bills";
type Panel = "item" | "record" | "bill" | "import" | "sync" | null;
type RecentRange = "today" | "week" | "month" | "previous" | "custom";

type StockItem = {
  id: string;
  name: string;
  amount: number;
  category: ItemCategory;
  spec?: string;
  source?: string;
  useCount: number;
  totalUses?: number;
  status: ItemStatus;
  createdAt: string;
  finishedAt?: string;
};

type UseRecord = { id: string; title: string; itemIds: string[]; date: string };
type UtilityBill = {
  id: string;
  name: string;
  amount: number;
  days: number;
  date: string;
  mode?: BillMode;
  startDate?: string;
  endDate?: string;
  openingBalance?: number;
  remainingBalance?: number;
  balanceDate?: string;
};
type SavedData = { items: StockItem[]; records: UseRecord[]; bills: UtilityBill[] };
type ImportCandidate = { id: string; name: string; amount: string; spec: string; quantity: string; totalUses: string; category: ItemCategory };
type SyncSession = { code: string; accountId: string; authToken: string; encryptionKey: string };
type SyncStatus = "offline" | "connecting" | "synced" | "saving" | "error";

const STORAGE_KEY = "tantan-inventory-v2";
const SYNC_SESSION_KEY = "tantan-sync-session-v1";
const SYNC_API_URL = typeof window !== "undefined" && window.location.hostname === "fishlay1991.github.io"
  ? "https://tantan-expense-splitter-1211.peppy-thyme-3004.chatgpt.site/api/sync"
  : "/api/sync";
const ORDER_SEED_KEY = "tantan-order-seed-20261211";
const CLEANUP_KEY = "tantan-remove-unrequested-demo-20261212";
const UNREQUESTED_DEMO_NAMES = new Set(["娃娃菜", "鸡蛋", "洗衣液"]);

const sampleOrderItems: StockItem[] = [
  {
    id: "order-20261211-meat-buns",
    name: "鲜汁大肉包（8只）",
    amount: 9.9,
    category: "食材",
    spec: "640g · 1袋",
    source: "线上订单",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-grain-buns",
    name: "多多五谷丰登馒头",
    amount: 12.9,
    category: "食材",
    spec: "200g · 1份",
    source: "线上订单",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-hotpot-vegetables",
    name: "麻辣烫涮菜组合",
    amount: 3.55,
    category: "食材",
    spec: "400g · 1份",
    source: "线上订单",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-luncheon-meat",
    name: "Smithfield 午餐肉肠",
    amount: 8.34,
    category: "食材",
    spec: "250g · 1盒",
    source: "线上订单",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
];

const initialData: SavedData = {
  items: sampleOrderItems,
  records: [],
  bills: [],
};

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return window.btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = window.atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function hashHex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeSyncCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function displaySyncCode(value: string) {
  const normalized = normalizeSyncCode(value).slice(0, 12);
  return normalized.match(/.{1,4}/g)?.join("-") ?? normalized;
}

function createSyncCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = crypto.getRandomValues(new Uint8Array(12));
  return displaySyncCode(Array.from(random, (byte) => alphabet[byte % alphabet.length]).join(""));
}

async function deriveSyncSession(codeValue: string, password: string): Promise<SyncSession> {
  const code = normalizeSyncCode(codeValue);
  const encoder = new TextEncoder();
  const accountId = await hashHex(`account:${code}`);
  const authToken = await hashHex(`auth:${code}:${password}`);
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  const encryptionKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(`tantan:${accountId}`), iterations: 180000 },
    material,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const exported = new Uint8Array(await crypto.subtle.exportKey("raw", encryptionKey));
  return { code: displaySyncCode(code), accountId, authToken, encryptionKey: bytesToBase64(exported) };
}

async function encryptSyncData(data: SavedData, session: SyncSession) {
  const key = await crypto.subtle.importKey("raw", base64ToBytes(session.encryptionKey), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(encrypted))}`;
}

async function decryptSyncData(payload: string, session: SyncSession): Promise<SavedData> {
  const [ivValue, encryptedValue] = payload.split(".");
  if (!ivValue || !encryptedValue) throw new Error("云端数据格式无效");
  const key = await crypto.subtle.importKey("raw", base64ToBytes(session.encryptionKey), "AES-GCM", false, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(ivValue) }, key, base64ToBytes(encryptedValue));
  return JSON.parse(new TextDecoder().decode(decrypted)) as SavedData;
}

function mergeById<T extends { id: string }>(preferred: T[], fallback: T[]) {
  const seen = new Set(preferred.map((value) => value.id));
  return [...preferred, ...fallback.filter((value) => !seen.has(value.id))];
}

function mergeSavedData(local: SavedData, cloud: SavedData): SavedData {
  return {
    items: mergeById(local.items, cloud.items),
    records: mergeById(local.records, cloud.records),
    bills: mergeById(local.bills, cloud.bills),
  };
}

function money(value: number) {
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 2 }).format(value);
}

function today() {
  const value = new Date();
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nowTimestamp() {
  return new Date().toISOString();
}

function localDateTimeInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function dateKey(value: string | Date) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value.slice(0, 10) : "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateFromKey(value: string) {
  return new Date(`${value}T12:00:00`);
}

function shiftDate(value: string, days: number) {
  const date = dateFromKey(value);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

function inclusiveDays(start: string, end: string) {
  const startTime = dateFromKey(dateKey(start)).getTime();
  const endTime = dateFromKey(dateKey(end)).getTime();
  return Math.max(1, Math.round((endTime - startTime) / 86400000) + 1);
}

function billModeOf(bill: UtilityBill): BillMode {
  return bill.mode ?? "postpaid";
}

function billStart(bill: UtilityBill) {
  return billModeOf(bill) === "postpaid" ? dateKey(bill.startDate ?? bill.date) : dateKey(bill.date);
}

function billEnd(bill: UtilityBill) {
  if (billModeOf(bill) === "postpaid") return dateKey(bill.endDate ?? shiftDate(bill.date, Math.max(1, bill.days) - 1));
  return bill.balanceDate ? dateKey(bill.balanceDate) : "";
}

function billAllocatedTotal(bill: UtilityBill) {
  if (billModeOf(bill) === "postpaid") return bill.amount;
  if (typeof bill.remainingBalance !== "number" || !bill.balanceDate) return null;
  return Math.max(0, (bill.openingBalance ?? 0) + bill.amount - bill.remainingBalance);
}

function billDailyShare(bill: UtilityBill) {
  const allocated = billAllocatedTotal(bill);
  const end = billEnd(bill);
  if (allocated === null || !end) return null;
  return allocated / inclusiveDays(billStart(bill), end);
}

function billCoversDate(bill: UtilityBill, value: string) {
  const end = billEnd(bill);
  return Boolean(end) && value >= billStart(bill) && value <= end;
}

function monthKey(value: string | Date) {
  return dateKey(value).slice(0, 7);
}

function monthLabel(value: string) {
  const [year, month] = value.split("-");
  return `${year}年${Number(month)}月`;
}

function shortMoney(value: number) {
  return `¥${value.toFixed(2).replace(/\.00$/, "")}`;
}

function recordDay(value: string) {
  const date = new Date(value.includes("T") ? value : `${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(date);
}

function recordTime(value: string) {
  if (!value.includes("T")) return "此前记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function categoryClass(category: ItemCategory) {
  return category === "食材" ? "food" : category === "日用" ? "daily" : "other";
}

function itemShare(item: StockItem) {
  if (item.totalUses && item.totalUses > 0) return item.amount / item.totalUses;
  if (item.status === "finished" && item.useCount > 0) return item.amount / item.useCount;
  return 0;
}

function canRecordUse(item: StockItem) {
  return !item.totalUses || item.useCount < item.totalUses;
}

function parseOrderScreenshot(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/[|｜]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const candidates: ImportCandidate[] = [];
  let titleLines: string[] = [];

  lines.forEach((line) => {
    const specMatch = line.match(/规格\s*[:：]?\s*(.+)/);
    if (specMatch && candidates.length > 0) {
      candidates[candidates.length - 1].spec = specMatch[1].trim();
      return;
    }
    const quantityMatch = line.match(/数量\s*[:：]?\s*(\d+)/);
    if (quantityMatch && candidates.length > 0) {
      candidates[candidates.length - 1].quantity = quantityMatch[1];
      return;
    }

    const paidMatch = line.match(/实\s*付[^\d]{0,10}(\d+(?:\.\d{1,2})?)/i);
    if (paidMatch) {
      const beforePaid = line.split(/实\s*付/i)[0].trim();
      if (beforePaid) titleLines.push(beforePaid);
      const productLines = titleLines.filter((value) => !/^(商品已送达|待取件|规格|单价|数量|生产日期|申请退款|加购物车|更多|开发票|再来一单|评价)/.test(value));
      const rawName = productLines.slice(-3).join(" ")
        .replace(/秒杀价|超值|促销价/g, "")
        .replace(/[【】\[\]]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (rawName) {
        const inlineSpec = rawName.match(/\d+(?:\.\d+)?\s*(?:kg|g|克|斤|ml|mL|L|毫升)(?:\s*[（(][^）)]+[）)])?/i)?.[0] ?? "";
        candidates.push({
          id: `import-${Date.now()}-${candidates.length}`,
          name: rawName,
          amount: paidMatch[1],
          spec: inlineSpec,
          quantity: "1",
          totalUses: "",
          category: "食材",
        });
      }
      titleLines = [];
      return;
    }

    if (!/^(规格|单价|数量|生产日期|申请退款|加购物车|更多|开发票|再来一单|评价)/.test(line)) {
      titleLines.push(line);
    }
  });

  return candidates;
}

export default function Home() {
  const [data, setData] = useState<SavedData>(initialData);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("today");
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>("records");
  const [panel, setPanel] = useState<Panel>(null);

  const [itemName, setItemName] = useState("");
  const [itemAmount, setItemAmount] = useState("");
  const [itemCategory, setItemCategory] = useState<ItemCategory>("食材");
  const [itemDate, setItemDate] = useState(today());
  const [itemUsePlan, setItemUsePlan] = useState<UsePlan>("unknown");
  const [itemTotalUses, setItemTotalUses] = useState("");
  const [recordTitle, setRecordTitle] = useState("今天这顿");
  const [recordDateTime, setRecordDateTime] = useState(() => localDateTimeInputValue());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [finishIds, setFinishIds] = useState<string[]>([]);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [recentRange, setRecentRange] = useState<RecentRange>("today");
  const [recentMonth, setRecentMonth] = useState(() => monthKey(new Date()));
  const [billName, setBillName] = useState("");
  const [billAmount, setBillAmount] = useState("");
  const [billMode, setBillMode] = useState<BillMode>("postpaid");
  const [billDate, setBillDate] = useState(today());
  const [billStartDate, setBillStartDate] = useState(today());
  const [billEndDate, setBillEndDate] = useState(today());
  const [billOpeningBalance, setBillOpeningBalance] = useState("0");
  const [billRemainingBalance, setBillRemainingBalance] = useState("");
  const [billBalanceDate, setBillBalanceDate] = useState(today());
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const date = new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(today());
  const [importDrafts, setImportDrafts] = useState<ImportCandidate[]>([]);
  const [importStatus, setImportStatus] = useState<"idle" | "reading" | "review" | "error">("idle");
  const [importProgress, setImportProgress] = useState(0);
  const [importMessage, setImportMessage] = useState("");
  const [importDate, setImportDate] = useState(today());
  const [importPreview, setImportPreview] = useState("");
  const [syncSession, setSyncSession] = useState<SyncSession | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("offline");
  const [syncReady, setSyncReady] = useState(false);
  const [syncCode, setSyncCode] = useState("");
  const [syncPassword, setSyncPassword] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const syncVersionRef = useRef(0);
  const syncSessionRef = useRef<SyncSession | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as SavedData;
        let nextData = parsed;
        if (!window.localStorage.getItem(CLEANUP_KEY)) {
          const removedIds = new Set(parsed.items.filter((item) => UNREQUESTED_DEMO_NAMES.has(item.name.trim())).map((item) => item.id));
          nextData = {
            items: parsed.items.filter((item) => !removedIds.has(item.id)),
            records: parsed.records
              .map((record) => ({ ...record, itemIds: record.itemIds.filter((id) => !removedIds.has(id)) }))
              .filter((record) => record.itemIds.length > 0),
            bills: [],
          };
          window.localStorage.setItem(CLEANUP_KEY, "1");
        }
        const seeded = window.localStorage.getItem(ORDER_SEED_KEY);
        if (!seeded) {
          const existingIds = new Set(nextData.items.map((item) => item.id));
          const additions = sampleOrderItems.filter((item) => !existingIds.has(item.id));
          setData({ ...nextData, items: [...additions, ...nextData.items] });
        } else {
          setData(nextData);
        }
      } catch { setData(initialData); }
    }
    window.localStorage.setItem(ORDER_SEED_KEY, "1");
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }, [data, ready]);

  async function syncRequest(session: SyncSession, action: "pull" | "push", payload?: string, baseVersion?: number) {
    return fetch(SYNC_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, accountId: session.accountId, authToken: session.authToken, payload, baseVersion }),
    });
  }

  async function pushToCloud(snapshot: SavedData, session = syncSessionRef.current) {
    if (!session) return;
    setSyncStatus("saving");
    try {
      const payload = await encryptSyncData(snapshot, session);
      const response = await syncRequest(session, "push", payload, syncVersionRef.current);
      const result = await response.json() as { version?: number; payload?: string; error?: string };
      if (response.status === 409 && result.payload && typeof result.version === "number") {
        const cloud = await decryptSyncData(result.payload, session);
        syncVersionRef.current = result.version;
        setData(mergeSavedData(snapshot, cloud));
        setSyncStatus("saving");
        return;
      }
      if (!response.ok || typeof result.version !== "number") throw new Error(result.error || "保存失败");
      syncVersionRef.current = result.version;
      setSyncStatus("synced");
      setSyncMessage("刚刚已同步");
    } catch {
      setSyncStatus("error");
      setSyncMessage("暂时无法同步，数据已保存在本机");
    }
  }

  async function connectSync(session: SyncSession, localData: SavedData, mergeLocal: boolean) {
    setSyncStatus("connecting");
    setSyncMessage("正在连接云端…");
    const response = await syncRequest(session, "pull");
    if (response.status === 404) {
      syncVersionRef.current = 0;
      syncSessionRef.current = session;
      setSyncSession(session);
      window.localStorage.setItem(SYNC_SESSION_KEY, JSON.stringify(session));
      await pushToCloud(localData, session);
      setSyncReady(true);
      return;
    }
    const result = await response.json() as { payload?: string; version?: number; error?: string };
    if (!response.ok || !result.payload || typeof result.version !== "number") throw new Error(result.error || "连接失败");
    const cloudData = await decryptSyncData(result.payload, session);
    const nextData = mergeLocal ? mergeSavedData(localData, cloudData) : cloudData;
    syncVersionRef.current = result.version;
    syncSessionRef.current = session;
    setSyncSession(session);
    window.localStorage.setItem(SYNC_SESSION_KEY, JSON.stringify(session));
    setData(nextData);
    setSyncReady(true);
    setSyncStatus("synced");
    setSyncMessage("云端数据已载入");
    if (mergeLocal && JSON.stringify(nextData) !== JSON.stringify(cloudData)) await pushToCloud(nextData, session);
  }

  useEffect(() => {
    if (!ready) return;
    const savedSession = window.localStorage.getItem(SYNC_SESSION_KEY);
    if (!savedSession) return;
    try {
      const session = JSON.parse(savedSession) as SyncSession;
      connectSync(session, data, false).catch(() => {
        setSyncStatus("error");
        setSyncMessage("自动同步失败，请重新连接");
        window.localStorage.removeItem(SYNC_SESSION_KEY);
      });
    } catch {
      window.localStorage.removeItem(SYNC_SESSION_KEY);
    }
    // Only restore the stored session once after local data is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    if (!ready || !syncReady || !syncSession) return;
    const timer = window.setTimeout(() => { pushToCloud(data, syncSession); }, 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, ready, syncReady, syncSession]);

  useEffect(() => {
    if (!syncReady || !syncSession) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await syncRequest(syncSession, "pull");
        const result = await response.json() as { payload?: string; version?: number };
        if (response.ok && result.payload && typeof result.version === "number" && result.version > syncVersionRef.current) {
          const cloud = await decryptSyncData(result.payload, syncSession);
          syncVersionRef.current = result.version;
          setData(cloud);
          setSyncStatus("synced");
          setSyncMessage("已收到另一台设备的更新");
        }
      } catch { /* Keep the local copy and retry on the next interval. */ }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [syncReady, syncSession]);

  const activeItems = useMemo(() => data.items.filter((item) => item.status === "active"), [data.items]);
  const finishedItems = useMemo(() => data.items.filter((item) => item.status === "finished"), [data.items]);
  const recordChoiceItems = useMemo(
    () => editingRecordId
      ? data.items.filter((item) => selectedIds.includes(item.id) || (item.status === "active" && canRecordUse(item)))
      : activeItems.filter(canRecordUse),
    [activeItems, data.items, editingRecordId, selectedIds],
  );
  const availableRecordMonths = useMemo(() => {
    const months = new Set(data.records.map((record) => monthKey(record.date)).filter(Boolean));
    const cursor = new Date();
    cursor.setDate(1);
    for (let index = 0; index < 12; index += 1) {
      months.add(monthKey(cursor));
      cursor.setMonth(cursor.getMonth() - 1);
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [data.records]);
  const recentRecords = useMemo(() => {
    const currentDay = today();
    const currentMonth = monthKey(currentDay);
    const weekDate = dateFromKey(currentDay);
    const weekStart = shiftDate(currentDay, -((weekDate.getDay() + 6) % 7));
    const previousDate = dateFromKey(currentDay);
    previousDate.setDate(1);
    previousDate.setMonth(previousDate.getMonth() - 1);
    const previousMonth = monthKey(previousDate);

    return data.records.filter((record) => {
      const recordDate = dateKey(record.date);
      const recordMonth = monthKey(record.date);
      if (recentRange === "today") return recordDate === currentDay;
      if (recentRange === "week") return recordDate >= weekStart && recordDate <= currentDay;
      if (recentRange === "month") return recordMonth === currentMonth;
      if (recentRange === "previous") return recordMonth === previousMonth;
      return recordMonth === recentMonth;
    });
  }, [data.records, recentMonth, recentRange]);
  const activeValue = activeItems.reduce((sum, item) => sum + item.amount, 0);
  const settledValue = finishedItems.reduce((sum, item) => sum + item.amount, 0);
  const dailyBills = data.bills.reduce((sum, bill) => sum + (billDailyShare(bill) ?? 0), 0);

  const calendarTotals = useMemo(() => {
    const totals: Record<string, { allocated: number; paid: number; pending: number }> = {};
    const ensure = (key: string) => totals[key] ?? (totals[key] = { allocated: 0, paid: 0, pending: 0 });

    data.items.forEach((item) => { ensure(dateKey(item.createdAt)).paid += item.amount; });

    data.records.forEach((record) => {
      const day = ensure(dateKey(record.date));
      record.itemIds.forEach((id) => {
        const item = data.items.find((value) => value.id === id);
        if (!item) return;
        if (itemShare(item) > 0) day.allocated += itemShare(item);
        else day.pending += 1;
      });
    });

    data.bills.forEach((bill) => {
      const paidDate = dateKey(bill.date);
      ensure(paidDate).paid += bill.amount;
      const dailyShare = billDailyShare(bill);
      const end = billEnd(bill);
      if (dailyShare === null || !end) {
        ensure(paidDate).pending += 1;
        return;
      }
      const start = billStart(bill);
      const days = inclusiveDays(start, end);
      for (let index = 0; index < days; index += 1) {
        ensure(shiftDate(start, index)).allocated += dailyShare;
      }
    });

    return totals;
  }, [data]);

  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const leading = (first.getDay() + 6) % 7;
    const days = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
    return [...Array.from({ length: leading }, () => null), ...Array.from({ length: days }, (_, index) => dateKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), index + 1)))];
  }, [calendarMonth]);

  const selectedTotals = calendarTotals[selectedDate] ?? { allocated: 0, paid: 0, pending: 0 };
  const selectedRecords = data.records.filter((record) => dateKey(record.date) === selectedDate);
  const selectedPurchases = data.items.filter((item) => dateKey(item.createdAt) === selectedDate);
  const selectedBills = data.bills.filter((bill) => dateKey(bill.date) === selectedDate);

  function openPanel(nextPanel: Exclude<Panel, null>) {
    if (nextPanel === "record") {
      setEditingRecordId(null);
      setSelectedIds([]);
      setFinishIds([]);
      setRecordTitle("今天这顿");
      setRecordDateTime(localDateTimeInputValue());
    }
    if (nextPanel === "import") {
      setImportDrafts([]);
      setImportStatus("idle");
      setImportProgress(0);
      setImportMessage("");
      setImportDate(today());
      setImportPreview("");
    }
    if (nextPanel === "bill") {
      setEditingBillId(null);
      setBillName("");
      setBillAmount("");
      setBillMode("postpaid");
      setBillDate(today());
      setBillStartDate(today());
      setBillEndDate(today());
      setBillOpeningBalance("0");
      setBillRemainingBalance("");
      setBillBalanceDate(today());
    }
    if (nextPanel === "sync") {
      setSyncCode(syncSession?.code ?? createSyncCode());
      setSyncPassword("");
      setSyncMessage(syncSession ? "这台设备正在自动同步" : "同一组同步码和密码可在其他设备登录");
    }
    setPanel(nextPanel);
  }

  async function submitSync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeSyncCode(syncCode);
    if (normalized.length < 8) {
      setSyncMessage("同步码至少需要 8 位");
      return;
    }
    if (syncPassword.length < 8) {
      setSyncMessage("密码至少需要 8 位");
      return;
    }
    setSyncStatus("connecting");
    setSyncMessage("正在安全连接云端…");
    try {
      const session = await deriveSyncSession(syncCode, syncPassword);
      await connectSync(session, data, true);
      setSyncCode(session.code);
      setSyncPassword("");
      setPanel(null);
    } catch (error) {
      setSyncStatus("error");
      setSyncMessage(error instanceof Error && error.message.includes("decrypt") ? "密码不正确，请重新输入" : error instanceof Error ? error.message : "连接失败，请稍后再试");
    }
  }

  function disconnectSync() {
    if (!window.confirm("确定让这台设备停止同步吗？本机已有数据会保留。")) return;
    window.localStorage.removeItem(SYNC_SESSION_KEY);
    syncSessionRef.current = null;
    syncVersionRef.current = 0;
    setSyncSession(null);
    setSyncReady(false);
    setSyncStatus("offline");
    setSyncMessage("这台设备已停止同步");
    setPanel(null);
  }

  async function readOrderScreenshot(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setImportStatus("error");
      setImportMessage("请选择订单截图图片");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setImportPreview(String(reader.result ?? ""));
    reader.readAsDataURL(file);
    setImportStatus("reading");
    setImportProgress(0.04);
    setImportMessage("正在读取截图中的商品信息");

    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker(["chi_sim", "eng"], undefined, {
        logger: (message) => {
          if (typeof message.progress === "number") setImportProgress(message.progress);
        },
      });
      try {
        const result = await worker.recognize(file);
        const parsed = parseOrderScreenshot(result.data.text);
        if (parsed.length === 0) {
          setImportStatus("error");
          setImportMessage("暂时没有识别到商品，请换一张更清晰、包含“实付”金额的订单截图");
          return;
        }
        setImportDrafts(parsed);
        setImportStatus("review");
        setImportMessage(`识别到 ${parsed.length} 件商品，请确认后添加`);
      } finally {
        await worker.terminate();
      }
    } catch {
      setImportStatus("error");
      setImportMessage("图片识别没有完成，请检查网络后重试");
    }
  }

  function updateImportDraft(id: string, patch: Partial<ImportCandidate>) {
    setImportDrafts((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function confirmImportedItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validDrafts = importDrafts.filter((item) => item.name.trim() && Number(item.amount) > 0);
    if (validDrafts.length === 0) return;
    const timestamp = Date.now();
    const importedItems: StockItem[] = validDrafts.map((item, index) => ({
      id: `item-${timestamp}-${index}`,
      name: item.name.trim(),
      amount: Number(item.amount),
      category: item.category,
      spec: [item.spec.trim(), Number(item.quantity) > 1 ? `${item.quantity} 件` : ""].filter(Boolean).join(" · "),
      source: "订单截图",
      useCount: 0,
      totalUses: Number(item.totalUses) > 0 ? Math.max(1, Math.round(Number(item.totalUses))) : undefined,
      status: "active",
      createdAt: importDate,
    }));
    setData((current) => ({ ...current, items: [...importedItems, ...current.items] }));
    setPanel(null);
    setView("items");
  }

  function editRecord(record: UseRecord) {
    const recordDate = new Date(record.date);
    setEditingRecordId(record.id);
    setSelectedIds(record.itemIds.filter((id) => data.items.some((item) => item.id === id)));
    setFinishIds([]);
    setRecordTitle(record.title);
    setRecordDateTime(Number.isNaN(recordDate.getTime()) ? localDateTimeInputValue() : localDateTimeInputValue(recordDate));
    setPanel("record");
  }

  function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(itemAmount);
    const totalUses = itemUsePlan === "known" ? Math.max(1, Math.round(Number(itemTotalUses))) : undefined;
    if (!itemName.trim() || amount <= 0 || (itemUsePlan === "known" && !Number(itemTotalUses))) return;
    const next: StockItem = {
      id: `item-${Date.now()}`,
      name: itemName.trim(),
      amount,
      category: itemCategory,
      useCount: 0,
      totalUses,
      status: "active",
      createdAt: itemDate,
    };
    setData((current) => ({ ...current, items: [next, ...current.items] }));
    setItemName("");
    setItemAmount("");
    setItemCategory("食材");
    setItemDate(today());
    setItemUsePlan("unknown");
    setItemTotalUses("");
    setPanel(null);
    setView("items");
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
    if (selectedIds.includes(id)) setFinishIds((current) => current.filter((value) => value !== id));
  }

  function toggleFinished(id: string) {
    setFinishIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedIds.length === 0) return;
    const chosenDate = new Date(recordDateTime);
    const recordDate = Number.isNaN(chosenDate.getTime()) ? nowTimestamp() : chosenDate.toISOString();
    setData((current) => {
      if (editingRecordId) {
        const existing = current.records.find((record) => record.id === editingRecordId);
        if (!existing) return current;
        const previousIds = new Set(existing.itemIds);
        const nextIds = new Set(selectedIds);
        return {
          ...current,
          items: current.items.map((item) => {
            const wasUsed = previousIds.has(item.id);
            const isUsed = nextIds.has(item.id);
            if (wasUsed === isUsed) return item;
            const nextCount = Math.max(0, item.useCount + (isUsed ? 1 : -1));
            return { ...item, useCount: item.totalUses ? Math.min(item.totalUses, nextCount) : nextCount };
          }),
          records: current.records.map((record) => record.id === editingRecordId
            ? { ...record, title: recordTitle.trim() || "一次使用", itemIds: selectedIds, date: recordDate }
            : record),
        };
      }

      return {
        ...current,
        items: current.items.map((item) => selectedIds.includes(item.id)
          ? {
              ...item,
              useCount: item.totalUses ? Math.min(item.totalUses, item.useCount + 1) : item.useCount + 1,
              status: finishIds.includes(item.id) ? "finished" : item.status,
              finishedAt: finishIds.includes(item.id) ? recordDate : item.finishedAt,
            }
          : item),
        records: [{ id: `record-${Date.now()}`, title: recordTitle.trim() || "一次使用", itemIds: selectedIds, date: recordDate }, ...current.records],
      };
    });
    setPanel(null);
    setEditingRecordId(null);
    if (!editingRecordId) setView("today");
  }

  function quickUse(id: string) {
    const target = data.items.find((item) => item.id === id);
    if (!target || !canRecordUse(target)) return;
    setData((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id ? { ...item, useCount: item.totalUses ? Math.min(item.totalUses, item.useCount + 1) : item.useCount + 1 } : item),
      records: [{ id: `record-${Date.now()}`, title: "快速记录", itemIds: [id], date: nowTimestamp() }, ...current.records],
    }));
    setBulkSelectedIds((current) => current.filter((value) => value !== id));
  }

  function toggleBulkSelected(id: string) {
    const target = data.items.find((item) => item.id === id);
    if (!target || !canRecordUse(target)) return;
    setBulkSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  function submitBulkUse() {
    if (bulkSelectedIds.length === 0) return;
    const recordDate = nowTimestamp();
    const chosenIds = bulkSelectedIds.filter((id) => {
      const item = data.items.find((value) => value.id === id);
      return item && canRecordUse(item);
    });
    if (chosenIds.length === 0) {
      setBulkSelectedIds([]);
      return;
    }
    setData((current) => ({
      ...current,
      items: current.items.map((item) => chosenIds.includes(item.id) ? { ...item, useCount: item.totalUses ? Math.min(item.totalUses, item.useCount + 1) : item.useCount + 1 } : item),
      records: [{ id: `record-${Date.now()}`, title: "批量使用", itemIds: chosenIds, date: recordDate }, ...current.records],
    }));
    setBulkSelectedIds([]);
  }

  function finishItem(id: string) {
    setData((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id
        ? { ...item, status: "finished", useCount: Math.max(1, item.useCount), finishedAt: today() }
        : item),
    }));
    setBulkSelectedIds((current) => current.filter((value) => value !== id));
  }

  function changeTotalUses(id: string) {
    const item = data.items.find((value) => value.id === id);
    if (!item) return;
    const answer = window.prompt("填写总共可以使用几次；留空则改为次数不确定。", item.totalUses ? String(item.totalUses) : "");
    if (answer === null) return;
    if (!answer.trim()) {
      setData((current) => ({ ...current, items: current.items.map((value) => value.id === id ? { ...value, totalUses: undefined } : value) }));
      return;
    }
    const nextTotal = Math.round(Number(answer));
    if (!Number.isFinite(nextTotal) || nextTotal < 1) return;
    setData((current) => ({
      ...current,
      items: current.items.map((value) => value.id === id ? { ...value, totalUses: Math.max(value.useCount, nextTotal) } : value),
    }));
  }

  function deleteItem(id: string) {
    const item = data.items.find((value) => value.id === id);
    if (!item || !window.confirm(`确定删除“${item.name}”吗？相关使用记录也会一起调整。`)) return;
    setData((current) => ({
      ...current,
      items: current.items.filter((value) => value.id !== id),
      records: current.records
        .map((record) => ({ ...record, itemIds: record.itemIds.filter((itemId) => itemId !== id) }))
        .filter((record) => record.itemIds.length > 0),
    }));
    setBulkSelectedIds((current) => current.filter((value) => value !== id));
  }

  function deleteBill(id: string) {
    const bill = data.bills.find((value) => value.id === id);
    if (!bill || !window.confirm(`确定删除“${bill.name}”吗？`)) return;
    setData((current) => ({ ...current, bills: current.bills.filter((value) => value.id !== id) }));
  }

  function editBill(bill: UtilityBill) {
    setEditingBillId(bill.id);
    setBillName(bill.name);
    setBillAmount(String(bill.amount));
    setBillMode(billModeOf(bill));
    setBillDate(dateKey(bill.date));
    setBillStartDate(billStart(bill));
    setBillEndDate(billEnd(bill) || dateKey(bill.date));
    setBillOpeningBalance(String(bill.openingBalance ?? 0));
    setBillRemainingBalance(typeof bill.remainingBalance === "number" ? String(bill.remainingBalance) : "");
    setBillBalanceDate(bill.balanceDate ? dateKey(bill.balanceDate) : today());
    setPanel("bill");
  }

  function saveBill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(billAmount);
    if (!billName.trim() || amount <= 0) return;
    if (billMode === "postpaid" && billEndDate < billStartDate) return;
    const hasBalance = billMode === "prepaid" && billRemainingBalance.trim() !== "";
    const nextBill: UtilityBill = {
      id: editingBillId ?? `bill-${Date.now()}`,
      name: billName.trim(),
      amount,
      date: billDate,
      mode: billMode,
      days: billMode === "postpaid" ? inclusiveDays(billStartDate, billEndDate) : (hasBalance ? inclusiveDays(billDate, billBalanceDate) : 1),
      startDate: billMode === "postpaid" ? billStartDate : undefined,
      endDate: billMode === "postpaid" ? billEndDate : undefined,
      openingBalance: billMode === "prepaid" ? Math.max(0, Number(billOpeningBalance) || 0) : undefined,
      remainingBalance: hasBalance ? Math.max(0, Number(billRemainingBalance)) : undefined,
      balanceDate: hasBalance ? billBalanceDate : undefined,
    };
    setData((current) => ({
      ...current,
      bills: editingBillId
        ? current.bills.map((bill) => bill.id === editingBillId ? nextBill : bill)
        : [nextBill, ...current.bills],
    }));
    setPanel(null);
    setEditingBillId(null);
    setView("ledger");
    setLedgerTab("bills");
  }

  function itemById(id: string) {
    return data.items.find((item) => item.id === id);
  }

  function navigate(nextView: View) {
    setView(nextView);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function moveCalendarMonth(offset: number) {
    const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + offset, 1);
    setCalendarMonth(next);
    const current = new Date();
    const isCurrentMonth = next.getFullYear() === current.getFullYear() && next.getMonth() === current.getMonth();
    setSelectedDate(isCurrentMonth ? today() : dateKey(next));
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <button className="brand" type="button" onClick={() => navigate("today")} aria-label="摊摊首页">
          <span className="brand-mark">摊</span>
          <span><b>摊摊</b><small>用过才算</small></span>
        </button>

        <nav className="side-nav" aria-label="主要功能">
          <button className={view === "today" ? "active" : ""} type="button" onClick={() => navigate("today")}><span>⌂</span><b>日常</b></button>
          <button className={view === "items" ? "active" : ""} type="button" onClick={() => navigate("items")}><span>□</span><b>置物间</b><em>{activeItems.length}</em></button>
          <button className={view === "ledger" ? "active" : ""} type="button" onClick={() => navigate("ledger")}><span>≡</span><b>生活簿</b></button>
        </nav>

        <div className="side-note">
          <span>今日小计</span>
          <strong>{money(dailyBills)}</strong>
          <small>水电等周期开销 / 天</small>
        </div>
      </aside>

      <section className="app-stage">
        <header className="app-header">
          <div>
            <p>{view === "today" ? "今天也算得明白" : view === "items" ? "还在慢慢使用" : "每一笔都有去处"}</p>
            <h1>{view === "today" ? "日常" : view === "items" ? "置物间" : "生活簿"}</h1>
          </div>
          <button className={`sync-pill ${syncStatus}`} type="button" onClick={() => openPanel("sync")}>
            <span>{syncStatus === "synced" ? "✓" : syncStatus === "saving" || syncStatus === "connecting" ? "↻" : "⌁"}</span>
            <b>{syncStatus === "synced" ? "已同步" : syncStatus === "saving" ? "同步中" : syncStatus === "connecting" ? "连接中" : syncStatus === "error" ? "同步异常" : "开启同步"}</b>
          </button>
        </header>

        <div className="view-frame" key={view}>
          {view === "today" && (
            <div className="today-view">
              <section className="quick-record-card">
                <button type="button" onClick={() => openPanel("record")}><span>✓</span>记录本次使用</button>
                <div><strong>{activeItems.length}</strong><span>样正在使用</span></div>
              </section>

              <section className="metric-grid" aria-label="记账概况">
                <article><span>仍在流转</span><strong>{money(activeValue)}</strong><small>{activeItems.length} 样东西还在用</small></article>
                <article><span>已经归档</span><strong>{money(settledValue)}</strong><small>{finishedItems.length} 样已归档</small></article>
                <article><span>居家日常</span><strong>{money(dailyBills)}</strong><small>平均每天</small></article>
              </section>

              <section className="surface-card usage-card">
                <div className="card-heading">
                  <div><span>每次使用都会留在这里</span><h3>最近使用</h3></div>
                  <button type="button" onClick={() => { setLedgerTab("records"); navigate("ledger"); }}>查看全部</button>
                </div>
                <div className="record-filters" aria-label="使用记录日期范围">
                  <div role="group" aria-label="快捷日期范围">
                    <button className={recentRange === "today" ? "active" : ""} type="button" onClick={() => setRecentRange("today")}>今日</button>
                    <button className={recentRange === "week" ? "active" : ""} type="button" onClick={() => setRecentRange("week")}>本周</button>
                    <button className={recentRange === "month" ? "active" : ""} type="button" onClick={() => setRecentRange("month")}>本月</button>
                    <button className={recentRange === "previous" ? "active" : ""} type="button" onClick={() => setRecentRange("previous")}>上月</button>
                  </div>
                  <select aria-label="选择月份" value={recentRange === "custom" ? recentMonth : ""} onChange={(event) => { if (event.target.value) { setRecentMonth(event.target.value); setRecentRange("custom"); } }}>
                    <option value="">选择月份</option>
                    {availableRecordMonths.map((month) => <option value={month} key={month}>{monthLabel(month)}</option>)}
                  </select>
                </div>
                <div className="usage-list">
                  {recentRecords.slice(0, 6).map((record) => {
                    const recordItems = record.itemIds.map((id) => itemById(id)).filter((item): item is StockItem => Boolean(item));
                    const usageText = recordItems.length === 1
                      ? `已使用 ${recordItems[0].useCount} 次`
                      : recordItems.length > 1
                        ? `使用次数：${recordItems.map((item) => `${item.name} ${item.useCount} 次`).join(" · ")}`
                        : "物品已移除";
                    return (
                      <article key={record.id}>
                        <time><b>{recordDay(record.date)}</b><span>{recordTime(record.date)}</span></time>
                        <div><h4>{recordItems.map((item) => item.name).join("、") || "物品已移除"}</h4><p>{usageText}</p></div>
                        <div className="usage-row-actions"><button type="button" onClick={() => editRecord(record)}>编辑</button></div>
                      </article>
                    );
                  })}
                  {recentRecords.length === 0 && <div className="usage-empty">这个时间段还没有使用记录</div>}
                </div>
              </section>
            </div>
          )}

          {view === "items" && (
            <div className="items-view">
              <div className="inventory-toolbar">
                {bulkSelectedIds.length > 0 && <button className="bulk-submit" type="button" onClick={submitBulkUse}>✓ 提交使用（{bulkSelectedIds.length}）</button>}
                <button type="button" onClick={() => openPanel("import")}><span>▣</span> 导入订单截图</button>
                <button type="button" onClick={() => openPanel("item")}><span>＋</span> 添加物品</button>
              </div>
              <div className="inventory-grid">
                {activeItems.map((item) => (
                  <article className={`inventory-card compact-inventory-card ${bulkSelectedIds.includes(item.id) ? "bulk-selected" : ""}`} key={item.id}>
                    <button className="bulk-check" type="button" aria-label={`选择${item.name}`} aria-pressed={bulkSelectedIds.includes(item.id)} disabled={!canRecordUse(item)} onClick={() => toggleBulkSelected(item.id)}>
                      {bulkSelectedIds.includes(item.id) ? "✓" : ""}
                    </button>
                    <span className={`item-glyph large ${categoryClass(item.category)}`}>{item.name.slice(0, 1)}</span>
                    <div className="inventory-main">
                      <div className="inventory-name-line">
                        <h3>{item.name}</h3>
                        <span className="pending-tag">{item.totalUses ? (item.useCount >= item.totalUses ? "次数已满" : `剩余 ${item.totalUses - item.useCount} 次`) : (item.useCount === 0 ? "等待使用" : "使用中")}</span>
                      </div>
                      <span className="item-meta">{[item.source, item.category, item.spec].filter(Boolean).join(" · ")}</span>
                      <div className="item-summary">
                        <strong>{money(item.amount)}</strong>
                        <span>{item.totalUses ? `已用 ${item.useCount} / ${item.totalUses} 次` : `已使用 ${item.useCount} 次`}</span>
                        {item.totalUses ? <span>{money(item.amount / item.totalUses)} / 次</span> : item.useCount > 0 && <span>预计 {money(item.amount / item.useCount)} / 次</span>}
                      </div>
                    </div>
                    <div className="inventory-controls">
                      <button className="use-button" type="button" disabled={!canRecordUse(item)} onClick={() => quickUse(item.id)}>{canRecordUse(item) ? "记录使用" : "已达次数"}</button>
                      <details className="more-menu">
                        <summary aria-label={`管理：${item.name}`}>管理</summary>
                        <div>
                          <button type="button" onClick={() => changeTotalUses(item.id)}>{item.totalUses ? "修改总次数" : "设置总次数"}</button>
                          <button type="button" onClick={() => finishItem(item.id)}>用完结算</button>
                          <button className="delete-action" type="button" onClick={() => deleteItem(item.id)}>删除物品</button>
                        </div>
                      </details>
                    </div>
                  </article>
                ))}
                {activeItems.length === 0 && <div className="empty-card"><span>○</span><b>置物间暂时是空的</b><small>添一件东西，就可以开始记录每次使用。</small></div>}
              </div>
            </div>
          )}

          {view === "ledger" && (
            <div className="ledger-view">
              <section className="ledger-summary">
                <div><span>全部已算清</span><strong>{money(settledValue)}</strong></div>
                <div><span>留下的使用记录</span><strong>{data.records.length}<small> 回</small></strong></div>
                <div><span>固定开销 / 天</span><strong>{money(dailyBills)}</strong></div>
              </section>

              <div className="segmented" role="tablist" aria-label="生活簿分类">
                <button className={ledgerTab === "records" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("records")}>月历</button>
                <button className={ledgerTab === "settled" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("settled")}>已归档</button>
                <button className={ledgerTab === "bills" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("bills")}>居家账单</button>
              </div>

              {ledgerTab === "records" && (
                <section className="calendar-panel">
                  <div className="calendar-head">
                    <button type="button" onClick={() => moveCalendarMonth(-1)} aria-label="上个月">‹</button>
                    <div><span>生活月历</span><h2>{calendarMonth.getFullYear()}年 {calendarMonth.getMonth() + 1}月</h2></div>
                    <button type="button" onClick={() => moveCalendarMonth(1)} aria-label="下个月">›</button>
                  </div>

                  <div className="calendar-weekdays" aria-hidden="true">
                    {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>{day}</span>)}
                  </div>
                  <div className="calendar-grid">
                    {calendarCells.map((key, index) => key ? (
                      <button className={`${selectedDate === key ? "selected" : ""} ${key === today() ? "today" : ""}`} type="button" key={key} onClick={() => setSelectedDate(key)}>
                        <b>{Number(key.slice(-2))}</b>
                        {(calendarTotals[key]?.allocated ?? 0) > 0 && <span className="calendar-allocated">分 {shortMoney(calendarTotals[key].allocated)}</span>}
                        {(calendarTotals[key]?.paid ?? 0) > 0 && <span className="calendar-paid">付 {shortMoney(calendarTotals[key].paid)}</span>}
                        {(calendarTotals[key]?.pending ?? 0) > 0 && <small>{calendarTotals[key].pending} 笔待结算</small>}
                      </button>
                    ) : <i key={`blank-${index}`} />)}
                  </div>

                  <div className="calendar-legend"><span><i />当天分摊</span><span><i />实际支付</span></div>

                  <div className="day-detail">
                    <div className="day-detail-head">
                      <div><span>{selectedDate.replaceAll('-', '.')}</span><h3>当日明细</h3></div>
                      <div className="day-totals"><span>分摊<strong>{money(selectedTotals.allocated)}</strong></span><span>支付<strong>{money(selectedTotals.paid)}</strong></span></div>
                    </div>

                    <div className="day-detail-grid">
                      <div>
                        <h4>当天分摊</h4>
                        {selectedRecords.map((record) => {
                          const settledParts = record.itemIds.map((id) => itemById(id)).filter((item): item is StockItem => Boolean(item));
                          const allocated = settledParts.reduce((sum, item) => sum + itemShare(item), 0);
                          const pending = settledParts.some((item) => itemShare(item) === 0);
                          return <article key={record.id}><div><b>{record.title}</b><small>{recordTime(record.date)} · {settledParts.map((item) => item.name).join('、')}</small></div><strong>{pending ? (allocated > 0 ? `${money(allocated)} + 待结算` : "待结算") : money(allocated)}</strong></article>;
                        })}
                        {data.bills.filter((bill) => billCoversDate(bill, selectedDate)).map((bill) => (
                          <article key={`share-${bill.id}`}><div><b>{bill.name}</b><small>{billModeOf(bill) === "postpaid" ? "账期补算" : "余额消耗"} · 第 {Math.round((dateFromKey(selectedDate).getTime() - dateFromKey(billStart(bill)).getTime()) / 86400000) + 1} 天</small></div><strong>{money(billDailyShare(bill) ?? 0)}</strong></article>
                        ))}
                        {data.bills.filter((bill) => billModeOf(bill) === "prepaid" && billDailyShare(bill) === null && dateKey(bill.date) === selectedDate).map((bill) => <article key={`pending-${bill.id}`}><div><b>{bill.name}</b><small>等待更新电费余额</small></div><strong>待结算</strong></article>)}
                        {selectedRecords.length === 0 && data.bills.filter((bill) => billCoversDate(bill, selectedDate) || (billModeOf(bill) === "prepaid" && billDailyShare(bill) === null && dateKey(bill.date) === selectedDate)).length === 0 && <p>当天没有分摊记录</p>}
                      </div>

                      <div>
                        <h4>实际支付</h4>
                        {selectedPurchases.map((item) => <article key={item.id}><div><b>{item.name}</b><small>{item.category}</small></div><strong>{money(item.amount)}</strong></article>)}
                        {selectedBills.map((bill) => <article key={bill.id}><div><b>{bill.name}</b><small>{billModeOf(bill) === "postpaid" ? "账单支付" : "电费充值"}</small></div><strong>{money(bill.amount)}</strong></article>)}
                        {selectedPurchases.length === 0 && selectedBills.length === 0 && <p>当天没有实际支付</p>}
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {ledgerTab === "settled" && (
                <section className="ledger-list settled-list">
                  {finishedItems.map((item) => (
                    <article key={item.id}>
                      <span className="settled-check">✓</span>
                      <div><h3>{item.name}</h3><p>{money(item.amount)} ÷ {item.totalUses ?? item.useCount} 次</p></div>
                      <div className="settled-side"><strong>{money(itemShare(item))}<small>/次</small></strong><button type="button" onClick={() => deleteItem(item.id)}>删除</button></div>
                    </article>
                  ))}
                  {finishedItems.length === 0 && <div className="empty-card"><span>✓</span><b>还没有归档的物品</b><small>用完结算后，结果会收在这里。</small></div>}
                </section>
              )}

              {ledgerTab === "bills" && (
                <section className="bill-panel">
                  <div className="bill-panel-head"><p>水费按账期补算，预付电费按余额变化分摊。</p><button type="button" onClick={() => openPanel("bill")}>＋ 添一项</button></div>
                  <div className="bill-grid">
                    {data.bills.map((bill) => {
                      const dailyShare = billDailyShare(bill);
                      const mode = billModeOf(bill);
                      const end = billEnd(bill);
                      const days = end ? inclusiveDays(billStart(bill), end) : 0;
                      return (
                        <article key={bill.id}>
                          <span className="bill-mark">{mode === "postpaid" ? "水" : "电"}</span>
                          <div><small>{mode === "postpaid" ? `先用后付 · ${days} 天` : dailyShare === null ? "先付后用 · 待更新余额" : `先付后用 · 已计算 ${days} 天`}</small><h3>{bill.name}</h3><p>{mode === "postpaid" ? `${money(bill.amount)} · ${billStart(bill)} 至 ${end}` : dailyShare === null ? `${money(bill.amount)} 充值` : `已消耗 ${money(billAllocatedTotal(bill) ?? 0)}`}</p></div>
                          <div className="bill-side"><strong>{dailyShare === null ? "待结算" : money(dailyShare)}{dailyShare !== null && <small>/天</small>}</strong><div><button type="button" onClick={() => editBill(bill)}>{mode === "prepaid" && dailyShare === null ? "更新余额" : "编辑"}</button><button type="button" onClick={() => deleteBill(bill.id)}>删除</button></div></div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </section>

      <nav className="bottom-nav" aria-label="手机端主要功能">
        <button className={view === "today" ? "active" : ""} type="button" onClick={() => navigate("today")}><span>⌂</span><b>日常</b></button>
        <button className={view === "items" ? "active" : ""} type="button" onClick={() => navigate("items")}><span>□</span><b>置物间</b></button>
        <button className="record-fab" type="button" onClick={() => openPanel("item")}><span>＋</span><b>添加物品</b></button>
        <button className={view === "ledger" ? "active" : ""} type="button" onClick={() => navigate("ledger")}><span>≡</span><b>生活簿</b></button>
      </nav>

      {panel && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setPanel(null)}>
          <section className="form-panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="form-header">
              <div><p>{panel === "item" ? "收进置物间" : panel === "record" ? (editingRecordId ? "调整已有记录" : "一次选好") : panel === "import" ? "从订单里识别" : panel === "sync" ? "在不同设备继续使用" : editingBillId ? "补充账单信息" : "按实际方式计算"}</p><h2 id="panel-title">{panel === "item" ? "添一件" : panel === "record" ? (editingRecordId ? "编辑记录" : "多选记录") : panel === "import" ? "导入订单截图" : panel === "sync" ? "云端同步" : editingBillId ? "编辑居家账单" : "添一项居家账单"}</h2></div>
              <button type="button" onClick={() => setPanel(null)} aria-label="关闭">×</button>
            </div>

            {panel === "item" && (
              <form onSubmit={addItem}>
                <label><span>东西叫什么</span><input autoFocus value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="例如：娃娃菜" required /></label>
                <div className="field-row">
                  <label><span>买了多少钱</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={itemAmount} onChange={(event) => setItemAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>放在哪一类</span><select value={itemCategory} onChange={(event) => setItemCategory(event.target.value as ItemCategory)}><option>食材</option><option>日用</option><option>其他</option></select></label>
                </div>
                <div className="field-row">
                  <label><span>使用次数</span><select value={itemUsePlan} onChange={(event) => setItemUsePlan(event.target.value as UsePlan)}><option value="unknown">暂时不确定</option><option value="known">已知总次数</option></select></label>
                  {itemUsePlan === "known" && <label><span>总共可以用几次</span><input type="number" inputMode="numeric" min="1" step="1" value={itemTotalUses} onChange={(event) => setItemTotalUses(event.target.value)} placeholder="例如：8" required /></label>}
                </div>
                <label><span>支付日期</span><input type="date" value={itemDate} onChange={(event) => setItemDate(event.target.value)} required /></label>
                <button className="submit-button" type="submit">收进置物间</button>
              </form>
            )}

            {panel === "record" && (
              <form onSubmit={saveRecord}>
                <label><span>这次是什么</span><input value={recordTitle} onChange={(event) => setRecordTitle(event.target.value)} placeholder="例如：今天晚饭" /></label>
                <label><span>使用日期和时间</span><input type="datetime-local" value={recordDateTime} onChange={(event) => setRecordDateTime(event.target.value)} required /></label>
                <fieldset>
                  <legend>勾选这次用到的东西</legend>
                  <div className="check-list">
                    {recordChoiceItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <div className={`check-row ${checked ? "checked" : ""}`} key={item.id}>
                          <button type="button" className="item-check" onClick={() => toggleSelected(item.id)} aria-pressed={checked}>
                            <span>{checked ? "✓" : ""}</span><b>{item.name}</b><small>已经用过 {item.useCount} 次</small>
                          </button>
                          {checked && !editingRecordId && <label className="finish-check"><input type="checkbox" checked={finishIds.includes(item.id)} onChange={() => toggleFinished(item.id)} /> 这次正好用完</label>}
                        </div>
                      );
                    })}
                    {recordChoiceItems.length === 0 && <p className="no-items">置物间还没有东西，请先添一件。</p>}
                  </div>
                </fieldset>
                <button className="submit-button" type="submit" disabled={selectedIds.length === 0}>{editingRecordId ? "保存修改" : `提交本次使用${selectedIds.length > 0 ? `（${selectedIds.length} 项）` : ""}`}</button>
              </form>
            )}

            {panel === "import" && (
              <form className="import-form" onSubmit={confirmImportedItems}>
                <label className="upload-zone">
                  <input type="file" accept="image/*" onChange={(event) => readOrderScreenshot(event.target.files?.[0])} />
                  <span>▣</span>
                  <b>{importStatus === "idle" ? "选择订单截图" : "重新选择截图"}</b>
                  <small>支持微信、淘宝、拼多多等订单截图</small>
                </label>

                {importPreview && <img className="import-preview" src={importPreview} alt="待识别的订单截图" />}

                {importStatus === "reading" && (
                  <div className="import-reading" role="status">
                    <div><span style={{ width: `${Math.max(6, Math.round(importProgress * 100))}%` }} /></div>
                    <p>{importMessage} · {Math.round(importProgress * 100)}%</p>
                  </div>
                )}

                {importStatus === "error" && <div className="import-message error" role="alert">{importMessage}</div>}

                {importStatus === "review" && (
                  <>
                    <div className="import-message"><b>{importMessage}</b><span>名称和金额都可以直接修改，确认无误后再添加。</span></div>
                    <div className="import-items">
                      {importDrafts.map((item, index) => (
                        <article className="import-item" key={item.id}>
                          <div className="import-item-head"><b>商品 {index + 1}</b><button type="button" onClick={() => setImportDrafts((current) => current.filter((value) => value.id !== item.id))}>删除</button></div>
                          <label><span>商品名称</span><input value={item.name} onChange={(event) => updateImportDraft(item.id, { name: event.target.value })} required /></label>
                          <div className="import-item-fields">
                            <label><span>实付金额</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={item.amount} onChange={(event) => updateImportDraft(item.id, { amount: event.target.value })} required /></div></label>
                            <label><span>数量</span><input type="number" inputMode="numeric" min="1" step="1" value={item.quantity} onChange={(event) => updateImportDraft(item.id, { quantity: event.target.value })} /></label>
                            <label><span>总次数（可选）</span><input type="number" inputMode="numeric" min="1" step="1" value={item.totalUses} onChange={(event) => updateImportDraft(item.id, { totalUses: event.target.value })} placeholder="不确定可留空" /></label>
                            <label><span>分类</span><select value={item.category} onChange={(event) => updateImportDraft(item.id, { category: event.target.value as ItemCategory })}><option>食材</option><option>日用</option><option>其他</option></select></label>
                          </div>
                          <label><span>规格</span><input value={item.spec} onChange={(event) => updateImportDraft(item.id, { spec: event.target.value })} placeholder="可不填" /></label>
                        </article>
                      ))}
                    </div>
                    <label><span>支付日期</span><input type="date" value={importDate} onChange={(event) => setImportDate(event.target.value)} required /></label>
                    <button className="submit-button" type="submit" disabled={importDrafts.length === 0}>确认添加 {importDrafts.length} 件商品</button>
                  </>
                )}
              </form>
            )}

            {panel === "sync" && (
              <form className="sync-form" onSubmit={submitSync}>
                {syncSession ? (
                  <>
                    <div className="sync-connected">
                      <span>✓</span>
                      <div><b>这台设备正在自动同步</b><small>{syncMessage || "每次修改都会保存到云端"}</small></div>
                    </div>
                    <label><span>你的同步码</span><div className="sync-code-display"><b>{syncSession.code}</b><button type="button" onClick={() => navigator.clipboard?.writeText(syncSession.code)}>复制</button></div></label>
                    <div className="form-tip"><b>在另一台设备使用</b><span>打开网站，点击“开启同步”，输入这组同步码和原来的密码。</span></div>
                    <button className="secondary-danger" type="button" onClick={disconnectSync}>让这台设备停止同步</button>
                  </>
                ) : (
                  <>
                    <div className="form-tip"><b>现有记录不会丢失</b><span>第一次连接会把当前设备的数据安全上传；之后在其他设备输入相同信息即可继续使用。</span></div>
                    <label><span>同步码</span><div className="sync-code-input"><input value={syncCode} onChange={(event) => setSyncCode(displaySyncCode(event.target.value))} autoCapitalize="characters" autoComplete="username" placeholder="例如：ABCD-EFGH-JKLM" required /><button type="button" onClick={() => setSyncCode(createSyncCode())}>换一个</button></div></label>
                    <label><span>密码</span><input type="password" value={syncPassword} onChange={(event) => setSyncPassword(event.target.value)} autoComplete="current-password" minLength={8} placeholder="至少 8 位，请妥善记住" required /></label>
                    <div className={`sync-message ${syncStatus === "error" ? "error" : ""}`} role="status">{syncMessage}</div>
                    <button className="submit-button" type="submit" disabled={syncStatus === "connecting"}>{syncStatus === "connecting" ? "正在连接…" : "开始同步"}</button>
                    <small className="sync-privacy">密码只用于生成设备密钥，云端保存的是加密后的数据；密码遗失后无法找回。</small>
                  </>
                )}
              </form>
            )}

            {panel === "bill" && (
              <form onSubmit={saveBill}>
                <label><span>计算方式</span><select value={billMode} onChange={(event) => setBillMode(event.target.value as BillMode)}><option value="postpaid">先用后付 · 水费、燃气费</option><option value="prepaid">先付后用 · 预付电费</option></select></label>
                <div className="form-tip"><b>{billMode === "postpaid" ? "账单出来后补算" : "充值先记支付，余额更新后再分摊"}</b><span>{billMode === "postpaid" ? "填写账单覆盖的开始和结束日期，费用会补到这段时间。" : "暂时不知道能用多久也没关系，当前余额可以以后再补充。"}</span></div>
                <label><span>名称</span><input autoFocus value={billName} onChange={(event) => setBillName(event.target.value)} placeholder={billMode === "postpaid" ? "例如：12月水费" : "例如：12月电费充值"} required /></label>
                <div className="field-row">
                  <label><span>{billMode === "postpaid" ? "账单金额" : "充值金额"}</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>{billMode === "postpaid" ? "支付日期" : "充值日期"}</span><input type="date" value={billDate} onChange={(event) => setBillDate(event.target.value)} required /></label>
                </div>

                {billMode === "postpaid" ? (
                  <>
                    <div className="field-row">
                      <label><span>账期开始</span><input type="date" value={billStartDate} onChange={(event) => setBillStartDate(event.target.value)} required /></label>
                      <label><span>账期结束</span><input type="date" min={billStartDate} value={billEndDate} onChange={(event) => setBillEndDate(event.target.value)} required /></label>
                    </div>
                    <div className="bill-preview"><span>{inclusiveDays(billStartDate, billEndDate)} 天平均每天</span><strong>{Number(billAmount) > 0 ? money(Number(billAmount) / inclusiveDays(billStartDate, billEndDate)) : "¥0.00"}</strong></div>
                  </>
                ) : (
                  <>
                    <div className="field-row">
                      <label><span>充值前余额</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0" step="0.01" value={billOpeningBalance} onChange={(event) => setBillOpeningBalance(event.target.value)} placeholder="0.00" /></div></label>
                      <label><span>当前剩余余额（可稍后填）</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0" step="0.01" value={billRemainingBalance} onChange={(event) => setBillRemainingBalance(event.target.value)} placeholder="暂时不知道可留空" /></div></label>
                    </div>
                    {billRemainingBalance.trim() !== "" && <label><span>余额记录日期</span><input type="date" min={billDate} value={billBalanceDate} onChange={(event) => setBillBalanceDate(event.target.value)} required /></label>}
                    <div className="bill-preview"><span>{billRemainingBalance.trim() === "" ? "当前状态" : `已消耗 ${money(Math.max(0, (Number(billOpeningBalance) || 0) + (Number(billAmount) || 0) - Number(billRemainingBalance)))}`}</span><strong>{billRemainingBalance.trim() === "" ? "待结算" : money(Math.max(0, (Number(billOpeningBalance) || 0) + (Number(billAmount) || 0) - Number(billRemainingBalance)) / inclusiveDays(billDate, billBalanceDate))}{billRemainingBalance.trim() !== "" && <small>/天</small>}</strong></div>
                  </>
                )}
                <button className="submit-button" type="submit">{editingBillId ? "保存修改" : "保存这项账单"}</button>
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
