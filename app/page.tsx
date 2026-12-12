"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type ItemCategory = "é£Ÿæ" | "æ—¥ç”¨" | "å…¶ä»–";
type ItemStatus = "active" | "finished";
type UsePlan = "unknown" | "known";
type BillMode = "postpaid" | "prepaid";
type View = "today" | "items" | "ledger";
type LedgerTab = "records" | "settled" | "bills";
type Panel = "item" | "record" | "bill" | "import" | null;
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

const STORAGE_KEY = "tantan-inventory-v2";
const ORDER_SEED_KEY = "tantan-order-seed-20261211";
const CLEANUP_KEY = "tantan-remove-unrequested-demo-20261212";
const UNREQUESTED_DEMO_NAMES = new Set(["å¨ƒå¨ƒèœ", "é¸¡è›‹", "æ´—è¡£æ¶²"]);

const sampleOrderItems: StockItem[] = [
  {
    id: "order-20261211-meat-buns",
    name: "é²œæ±å¤§è‚‰åŒ…ï¼ˆ8åªï¼‰",
    amount: 9.9,
    category: "é£Ÿæ",
    spec: "640g Â· 1è¢‹",
    source: "çº¿ä¸Šè®¢å•",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-grain-buns",
    name: "å¤šå¤šäº”è°·ä¸°ç™»é¦’å¤´",
    amount: 12.9,
    category: "é£Ÿæ",
    spec: "200g Â· 1ä»½",
    source: "çº¿ä¸Šè®¢å•",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-hotpot-vegetables",
    name: "éº»è¾£çƒ«æ¶®èœç»„åˆ",
    amount: 3.55,
    category: "é£Ÿæ",
    spec: "400g Â· 1ä»½",
    source: "çº¿ä¸Šè®¢å•",
    useCount: 0,
    status: "active",
    createdAt: "2026-12-11",
  },
  {
    id: "order-20261211-luncheon-meat",
    name: "Smithfield åˆé¤è‚‰è‚ ",
    amount: 8.34,
    category: "é£Ÿæ",
    spec: "250g Â· 1ç›’",
    source: "çº¿ä¸Šè®¢å•",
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
  return `${year}å¹´${Number(month)}æœˆ`;
}

function shortMoney(value: number) {
  return `Â¥${value.toFixed(2).replace(/\.00$/, "")}`;
}

function recordDay(value: string) {
  const date = new Date(value.includes("T") ? value : `${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(date);
}

function recordTime(value: string) {
  if (!value.includes("T")) return "æ­¤å‰è®°å½•";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function categoryClass(category: ItemCategory) {
  return category === "é£Ÿæ" ? "food" : category === "æ—¥ç”¨" ? "daily" : "other";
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
    .map((line) => line.replace(/[|ï½œ]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const candidates: ImportCandidate[] = [];
  let titleLines: string[] = [];

  lines.forEach((line) => {
    const specMatch = line.match(/è§„æ ¼\s*[:ï¼š]?\s*(.+)/);
    if (specMatch && candidates.length > 0) {
      candidates[candidates.length - 1].spec = specMatch[1].trim();
      return;
    }
    const quantityMatch = line.match(/æ•°é‡\s*[:ï¼š]?\s*(\d+)/);
    if (quantityMatch && candidates.length > 0) {
      candidates[candidates.length - 1].quantity = quantityMatch[1];
      return;
    }

    const paidMatch = line.match(/å®\s*ä»˜[^\d]{0,10}(\d+(?:\.\d{1,2})?)/i);
    if (paidMatch) {
      const beforePaid = line.split(/å®\s*ä»˜/i)[0].trim();
      if (beforePaid) titleLines.push(beforePaid);
      const productLines = titleLines.filter((value) => !/^(å•†å“å·²é€è¾¾|å¾…å–ä»¶|è§„æ ¼|å•ä»·|æ•°é‡|ç”Ÿäº§æ—¥æœŸ|ç”³è¯·é€€æ¬¾|åŠ è´­ç‰©è½¦|æ›´å¤š|å¼€å‘ç¥¨|å†æ¥ä¸€å•|è¯„ä»·)/.test(value));
      const rawName = productLines.slice(-3).join(" ")
        .replace(/ç§’æ€ä»·|è¶…å€¼|ä¿ƒé”€ä»·/g, "")
        .replace(/[ã€ã€‘\[\]]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (rawName) {
        const inlineSpec = rawName.match(/\d+(?:\.\d+)?\s*(?:kg|g|å…‹|æ–¤|ml|mL|L|æ¯«å‡)(?:\s*[ï¼ˆ(][^ï¼‰)]+[ï¼‰)])?/i)?.[0] ?? "";
        candidates.push({
          id: `import-${Date.now()}-${candidates.length}`,
          name: rawName,
          amount: paidMatch[1],
          spec: inlineSpec,
          quantity: "1",
          totalUses: "",
          category: "é£Ÿæ",
        });
      }
      titleLines = [];
      return;
    }

    if (!/^(è§„æ ¼|å•ä»·|æ•°é‡|ç”Ÿäº§æ—¥æœŸ|ç”³è¯·é€€æ¬¾|åŠ è´­ç‰©è½¦|æ›´å¤š|å¼€å‘ç¥¨|å†æ¥ä¸€å•|è¯„ä»·)/.test(line)) {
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
  const [itemCategory, setItemCategory] = useState<ItemCategory>("é£Ÿæ");
  const [itemDate, setItemDate] = useState(today());
  const [itemUsePlan, setItemUsePlan] = useState<UsePlan>("unknown");
  const [itemTotalUses, setItemTotalUses] = useState("");
  const [recordTitle, setRecordTitle] = useState("ä»Šå¤©è¿™é¡¿");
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
    const totals: Record<string, { alloÖÚ$z{-®éÜj×FVC¢çVÖ&W#²–C¢çVÖ&W#²VæF–æs¢çVÖ&W"ÓâÒ·Ó°¢6öç7BVç7W&RÒ†¶W“¢7G&–ær’ÓâF÷FÇ5¶¶W•Òóò‡F÷FÇ5¶¶W•ÒÒ²ÆÆö6FVC¢Â–C¢ÂVæF–æs¢Ò“° ¢FFæ—FV×2æf÷$V6‚‚†—FVÒ’Óâ²Vç7W&R†FFT¶W’†—FVÒæ7&VFVDB’’ç–B³Ò—FVÒæÖ÷VçC²Ò“° ¢FFç&V6÷&G2æf÷$V6‚‚‡&V6÷&B’Óâ°¢6öç7BF’ÒVç7W&R†FFT¶W’‡&V6÷&BæFFR’“°¢&V6÷&Bæ—FVÔ–G2æf÷$V6‚‚†–B’Óâ°¢6öç7B—FVÒÒFFæ—FV×2æf–æB‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–B“°¢–b‚—FVÒ’&WGW&ã°¢–b†—FVÕ6†&R†—FVÒ’â’F’æÆÆö6FVB³Ò—FVÕ6†&R†—FVÒ“°¢VÇ6RF’çVæF–ær³Ò°¢Ò“°¢Ò“° ¢FFæ&–ÆÇ2æf÷$V6‚‚†&–ÆÂ’Óâ°¢6öç7B–DFFRÒFFT¶W’†&–ÆÂæFFR“°¢Vç7W&R‡–DFFR’ç–B³Ò&–ÆÂæÖ÷VçC°¢6öç7BF–Ç•6†&RÒ&–ÆÄF–Ç•6†&R†&–ÆÂ“°¢6öç7BVæBÒ&–ÆÄVæB†&–ÆÂ“°¢–b†F–Ç•6†&RÓÓÒçVÆÂÇÂVæB’°¢Vç7W&R‡–DFFR’çVæF–ær³Ò°¢&WGW&ã°¢Ğ¢6öç7B7F'BÒ&–ÆÅ7F'B†&–ÆÂ“°¢6öç7BF—2Ò–æ6ÇW6—fTF—2‡7F'BÂVæB“°¢f÷"†ÆWB–æFW‚Ò²–æFW‚ÂF—3²–æFW‚³Ò’°¢Vç7W&R‡6†–gDFFR‡7F'BÂ–æFW‚’’æÆÆö6FVB³ÒF–Ç•6†&S°¢Ğ¢Ò“° ¢&WGW&âF÷FÇ3°¢ÒÂ¶FFÒ“° ¢6öç7B6ÆVæF$6VÆÇ2ÒW6TÖVÖò‚‚’Óâ°¢6öç7Bf—'7BÒæWrFFR†6ÆVæF$ÖöçF‚ævWDgVÆÅ–V"‚’Â6ÆVæF$ÖöçF‚ævWDÖöçF‚‚’Â“°¢6öç7BÆVF–ærÒ†f—'7BævWDF’‚’²b’Rs°¢6öç7BF—2ÒæWrFFR†6ÆVæF$ÖöçF‚ævWDgVÆÅ–V"‚’Â6ÆVæF$ÖöçF‚ævWDÖöçF‚‚’²Â’ævWDFFR‚“°¢&WGW&â²ââä'&’æg&öÒ‡²ÆVæwFƒ¢ÆVF–ærÒÂ‚’ÓâçVÆÂ’Âââä'&’æg&öÒ‡²ÆVæwFƒ¢F—2ÒÂ…òÂ–æFW‚’ÓâFFT¶W’†æWrFFR†6ÆVæF$ÖöçF‚ævWDgVÆÅ–V"‚’Â6ÆVæF$ÖöçF‚ævWDÖöçF‚‚’Â–æFW‚²’’•Ó°¢ÒÂ¶6ÆVæF$ÖöçF…Ò“° ¢6öç7B6VÆV7FVEF÷FÇ2Ò6ÆVæF%F÷FÇ5·6VÆV7FVDFFUÒóò²ÆÆö6FVC¢Â–C¢ÂVæF–æs¢Ó°¢6öç7B6VÆV7FVE&V6÷&G2ÒFFç&V6÷&G2æf–ÇFW"‚‡&V6÷&B’ÓâFFT¶W’‡&V6÷&BæFFR’ÓÓÒ6VÆV7FVDFFR“°¢6öç7B6VÆV7FVEW&6†6W2ÒFFæ—FV×2æf–ÇFW"‚†—FVÒ’ÓâFFT¶W’†—FVÒæ7&VFVDB’ÓÓÒ6VÆV7FVDFFR“°¢6öç7B6VÆV7FVD&–ÆÇ2ÒFFæ&–ÆÇ2æf–ÇFW"‚†&–ÆÂ’ÓâFFT¶W’†&–ÆÂæFFR’ÓÓÒ6VÆV7FVDFFR“° ¢gVæ7F–öâ÷VåæVÂ†æW‡EæVÃ¢W†6ÇVFSÅæVÂÂçVÆÃâ’°¢–b†æW‡EæVÂÓÓÒ'&V6÷&B"’°¢6WDVF—F–æu&V6÷&D–B†çVÆÂ“°¢6WE6VÆV7FVD–G2…µÒ“°¢6WDf–æ—6„–G2…µÒ“°¢6WE&V6÷&EF—FÆR‚.K¸®ZJ‹ùšò"“°¢6WE&V6÷&DFFUF–ÖR†Æö6ÄFFUF–ÖT–çWEfÇVR‚’“°¢Ğ¢–b†æW‡EæVÂÓÓÒ&–×÷'B"’°¢6WD–×÷'DG&gG2…µÒ“°¢6WD–×÷'E7FGW2‚&–FÆR"“°¢6WD–×÷'E&öw&W72ƒ“°¢6WD–×÷'DÖW76vR‚""“°¢6WD–×÷'DFFR‡FöF’‚’“°¢6WD–×÷'E&Wf–Wr‚""“°¢Ğ¢–b†æW‡EæVÂÓÓÒ&&–ÆÂ"’°¢6WDVF—F–æt&–ÆÄ–B†çVÆÂ“°¢6WD&–ÆÄæÖR‚""“°¢6WD&–ÆÄÖ÷VçB‚""“°¢6WD&–ÆÄÖöFR‚'÷7G–B"“°¢6WD&–ÆÄFFR‡FöF’‚’“°¢6WD&–ÆÅ7F'DFFR‡FöF’‚’“°¢6WD&–ÆÄVæDFFR‡FöF’‚’“°¢6WD&–ÆÄ÷Væ–æt&Ææ6R‚#"“°¢6WD&–ÆÅ&VÖ–æ–æt&Ææ6R‚""“°¢6WD&–ÆÄ&Ææ6TFFR‡FöF’‚’“°¢Ğ¢6WEæVÂ†æW‡EæVÂ“°¢Ğ ¢7–æ2gVæ7F–öâ&VD÷&FW%67&VVç6†÷B†f–ÆSó¢f–ÆR’°¢–b‚f–ÆR’&WGW&ã°¢–b‚f–ÆRçG—Rç7F'G5v—F‚‚&–ÖvRò"’’°¢6WD–×÷'E7FGW2‚&W'&÷""“°¢6WD–×÷'DÖW76vR‚.Šû~˜hºŠê.XÙ^hŠ®Y»îY»îx˜r"“°¢&WGW&ã°¢Ğ ¢6öç7B&VFW"ÒæWrf–ÆU&VFW"‚“°¢&VFW"æöæÆöBÒ‚’Óâ6WD–×÷'E&Wf–Wr…7G&–ær‡&VFW"ç&W7VÇBóò""’“°¢&VFW"ç&VD4FFU$Â†f–ÆR“°¢6WD–×÷'E7FGW2‚'&VF–ær"“°¢6WD–×÷'E&öw&W72ƒãB“°¢6WD–×÷'DÖW76vR‚.jÚ>YÊŠû¾XùnhŠ®Y»îKŠŞy¨NYXnY8Kúhò"“° ¢G'’°¢6öç7B²7&VFUv÷&¶W"ÒÒv—B–×÷'B‚'FW76W&7Bæ§2"“°¢6öç7Bv÷&¶W"Òv—B7&VFUv÷&¶W"…²&6†•÷6–Ò"Â&Vær%ÒÂVæFVf–æVBÂ°¢ÆövvW#¢†ÖW76vR’Óâ°¢–b‡G—VöbÖW76vRç&öw&W72ÓÓÒ&çVÖ&W""’6WD–×÷'E&öw&W72†ÖW76vRç&öw&W72“°¢ÒÀ¢Ò“°¢G'’°¢6öç7B&W7VÇBÒv—Bv÷&¶W"ç&V6övæ—¦R†f–ÆR“°¢6öç7B'6VBÒ'6T÷&FW%67&VVç6†÷B‡&W7VÇBæFFçFW‡B“°¢–b‡'6VBæÆVæwF‚ÓÓÒ’°¢6WD–×÷'E7FGW2‚&W'&÷""“°¢6WD–×÷'DÖW76vR‚.i¨.i{nk*iÈŠønXŠ¾X‹YXnY8ûÈÎŠû~hÚ.Kˆ[Êi»Nkˆ^i›8XÈ^Y
¾(	ÎZéîK¹(	Ş˜yš)Şy¨NŠê.XÙ^hŠ®Y»â"“°¢&WGW&ã°¢Ğ¢6WD–×÷'DG&gG2‡'6VB“°¢6WD–×÷'E7FGW2‚'&Wf–Wr"“°¢6WD–×÷'DÖW76vR†ŠønXŠ¾X‹G·'6VBæÆVæwF‡ÒK»nYXnY8ûÈÎŠû~zîŠêNYîk{¾Xª“°¢Òf–æÆÇ’°¢v—Bv÷&¶W"çFW&Ö–æFR‚“°¢Ğ¢Ò6F6‚°¢6WD–×÷'E7FGW2‚&W'&÷""“°¢6WD–×÷'DÖW76vR‚.Y»îx˜~ŠønXŠ¾k*iÈZèÎh‰ûÈÎŠû~j8iú^{Ù{¹ÎYî˜xŞŠùR"“°¢Ğ¢Ğ ¢gVæ7F–öâWFFT–×÷'DG&gB†–C¢7G&–ærÂF6ƒ¢'F–ÃÄ–×÷'D6æF–FFSâ’°¢6WD–×÷'DG&gG2‚†7W'&VçB’Óâ7W'&VçBæÖ‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–Bò²ââæ—FVÒÂââçF6‚Ò¢—FVÒ’“°¢Ğ ¢gVæ7F–öâ6öæf—&Ô–×÷'FVD—FV×2†WfVçC¢f÷&ÔWfVçCÄ…DÔÄf÷&ÔVÆVÖVçCâ’°¢WfVçBç&WfVçDFVfVÇB‚“°¢6öç7BfÆ–DG&gG2Ò–×÷'DG&gG2æf–ÇFW"‚†—FVÒ’Óâ—FVÒææÖRçG&–Ò‚’bbçVÖ&W"†—FVÒæÖ÷VçB’â“°¢–b‡fÆ–DG&gG2æÆVæwF‚ÓÓÒ’&WGW&ã°¢6öç7BF–ÖW7F×ÒFFRææ÷r‚“°¢6öç7B–×÷'FVD—FV×3¢7Fö6´—FVÕµÒÒfÆ–DG&gG2æÖ‚†—FVÒÂ–æFW‚’Óâ‡°¢–C¢—FVÒÒG·F–ÖW7F×ÒÒG¶–æFW‡ÖÀ¢æÖS¢—FVÒææÖRçG&–Ò‚’À¢Ö÷VçC¢çVÖ&W"†—FVÒæÖ÷VçB’À¢6FVv÷'“¢—FVÒæ6FVv÷'’À¢7V3¢¶—FVÒç7V2çG&–Ò‚’ÂçVÖ&W"†—FVÒçVçF—G’’âòG¶—FVÒçVçF—G—ÒK»f¢"%Òæf–ÇFW"„&ööÆVâ’æ¦ö–â‚"+r"’À¢6÷W&6S¢.Šê.XÙ^hŠ®Y»â"À¢W6T6÷VçC¢À¢F÷FÅW6W3¢çVÖ&W"†—FVÒçF÷FÅW6W2’âòÖF‚æÖ‚ƒÂÖF‚ç&÷VæB„çVÖ&W"†—FVÒçF÷FÅW6W2’’’¢VæFVf–æVBÀ¢7FGW3¢&7F—fR"À¢7&VFVDC¢–×÷'DFFRÀ¢Ò’“°¢6WDFF‚†7W'&VçB’Óâ‡²ââæ7W'&VçBÂ—FV×3¢²ââæ–×÷'FVD—FV×2Âââæ7W'&VçBæ—FV×5ÒÒ’“°¢6WEæVÂ†çVÆÂ“°¢6WEf–Wr‚&—FV×2"“°¢Ğ ¢gVæ7F–öâVF—E&V6÷&B‡&V6÷&C¢W6U&V6÷&B’°¢6öç7B&V6÷&DFFRÒæWrFFR‡&V6÷&BæFFR“°¢6WDVF—F–æu&V6÷&D–B‡&V6÷&Bæ–B“°¢6WE6VÆV7FVD–G2‡&V6÷&Bæ—FVÔ–G2æf–ÇFW"‚†–B’ÓâFFæ—FV×2ç6öÖR‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–B’’“°¢6WDf–æ—6„–G2…µÒ“°¢6WE&V6÷&EF—FÆR‡&V6÷&BçF—FÆR“°¢6WE&V6÷&DFFUF–ÖR„çVÖ&W"æ—4æâ‡&V6÷&DFFRævWEF–ÖR‚’’òÆö6ÄFFUF–ÖT–çWEfÇVR‚’¢Æö6ÄFFUF–ÖT–çWEfÇVR‡&V6÷&DFFR’“°¢6WEæVÂ‚'&V6÷&B"“°¢Ğ ¢gVæ7F–öâFD—FVÒ†WfVçC¢f÷&ÔWfVçCÄ…DÔÄf÷&ÔVÆVÖVçCâ’°¢WfVçBç&WfVçDFVfVÇB‚“°¢6öç7BÖ÷VçBÒçVÖ&W"†—FVÔÖ÷VçB“°¢6öç7BF÷FÅW6W2Ò—FVÕW6UÆâÓÓÒ&¶æ÷vâ"òÖF‚æÖ‚ƒÂÖF‚ç&÷VæB„çVÖ&W"†—FVÕF÷FÅW6W2’’’¢VæFVf–æVC°¢–b‚—FVÔæÖRçG&–Ò‚’ÇÂÖ÷VçBÃÒÇÂ†—FVÕW6UÆâÓÓÒ&¶æ÷vâ"bbçVÖ&W"†—FVÕF÷FÅW6W2’’’&WGW&ã°¢6öç7BæW‡C¢7Fö6´—FVÒÒ°¢–C¢—FVÒÒG´FFRææ÷r‚—ÖÀ¢æÖS¢—FVÔæÖRçG&–Ò‚’À¢Ö÷VçBÀ¢6FVv÷'“¢—FVÔ6FVv÷'’À¢W6T6÷VçC¢À¢F÷FÅW6W2À¢7FGW3¢&7F—fR"À¢7&VFVDC¢—FVÔFFRÀ¢Ó°¢6WDFF‚†7W'&VçB’Óâ‡²ââæ7W'&VçBÂ—FV×3¢¶æW‡BÂââæ7W'&VçBæ—FV×5ÒÒ’“°¢6WD—FVÔæÖR‚""“°¢6WD—FVÔÖ÷VçB‚""“°¢6WD—FVÔ6FVv÷'’‚.š9şiÙ"“°¢6WD—FVÔFFR‡FöF’‚’“°¢6WD—FVÕW6UÆâ‚'Væ¶æ÷vâ"“°¢6WD—FVÕF÷FÅW6W2‚""“°¢6WEæVÂ†çVÆÂ“°¢6WEf–Wr‚&—FV×2"“°¢Ğ ¢gVæ7F–öâFövvÆU6VÆV7FVB†–C¢7G&–ær’°¢6WE6VÆV7FVD–G2‚†7W'&VçB’Óâ7W'&VçBæ–æ6ÇVFW2†–B’ò7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’¢²ââæ7W'&VçBÂ–EÒ“°¢–b‡6VÆV7FVD–G2æ–æ6ÇVFW2†–B’’6WDf–æ—6„–G2‚†7W'&VçB’Óâ7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’“°¢Ğ ¢gVæ7F–öâFövvÆTf–æ—6†VB†–C¢7G&–ær’°¢6WDf–æ—6„–G2‚†7W'&VçB’Óâ7W'&VçBæ–æ6ÇVFW2†–B’ò7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’¢²ââæ7W'&VçBÂ–EÒ“°¢Ğ ¢gVæ7F–öâ6fU&V6÷&B†WfVçC¢f÷&ÔWfVçCÄ…DÔÄf÷&ÔVÆVÖVçCâ’°¢WfVçBç&WfVçDFVfVÇB‚“°¢–b‡6VÆV7FVD–G2æÆVæwF‚ÓÓÒ’&WGW&ã°¢6öç7B6†÷6VäFFRÒæWrFFR‡&V6÷&DFFUF–ÖR“°¢6öç7B&V6÷&DFFRÒçVÖ&W"æ—4æâ†6†÷6VäFFRævWEF–ÖR‚’’òæ÷uF–ÖW7F×‚’¢6†÷6VäFFRçFô•4õ7G&–ær‚“°¢6WDFF‚†7W'&VçB’Óâ°¢–b†VF—F–æu&V6÷&D–B’°¢6öç7BW†—7F–ærÒ7W'&VçBç&V6÷&G2æf–æB‚‡&V6÷&B’Óâ&V6÷&Bæ–BÓÓÒVF—F–æu&V6÷&D–B“°¢–b‚W†—7F–ær’&WGW&â7W'&VçC°¢6öç7B&Wf–÷W4–G2ÒæWr6WB†W†—7F–æræ—FVÔ–G2“°¢6öç7BæW‡D–G2ÒæWr6WB‡6VÆV7FVD–G2“°¢&WGW&â°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚†—FVÒ’Óâ°¢6öç7Bv5W6VBÒ&Wf–÷W4–G2æ†2†—FVÒæ–B“°¢6öç7B—5W6VBÒæW‡D–G2æ†2†—FVÒæ–B“°¢–b‡v5W6VBÓÓÒ—5W6VB’&WGW&â—FVÓ°¢6öç7BæW‡D6÷VçBÒÖF‚æÖ‚ƒÂ—FVÒçW6T6÷VçB²†—5W6VBò¢Ó’“°¢&WGW&â²ââæ—FVÒÂW6T6÷VçC¢—FVÒçF÷FÅW6W2òÖF‚æÖ–â†—FVÒçF÷FÅW6W2ÂæW‡D6÷VçB’¢æW‡D6÷VçBÓ°¢Ò’À¢&V6÷&G3¢7W'&VçBç&V6÷&G2æÖ‚‡&V6÷&B’Óâ&V6÷&Bæ–BÓÓÒVF—F–æu&V6÷&D–@¢ò²ââç&V6÷&BÂF—FÆS¢&V6÷&EF—FÆRçG&–Ò‚’ÇÂ.KˆjÊKÛşyJ‚"Â—FVÔ–G3¢6VÆV7FVD–G2ÂFFS¢&V6÷&DFFRĞ¢¢&V6÷&B’À¢Ó°¢Ğ ¢&WGW&â°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚†—FVÒ’Óâ6VÆV7FVD–G2æ–æ6ÇVFW2†—FVÒæ–B¢ò°¢ââæ—FVÒÀ¢W6T6÷VçC¢—FVÒçF÷FÅW6W2òÖF‚æÖ–â†—FVÒçF÷FÅW6W2Â—FVÒçW6T6÷VçB²’¢—FVÒçW6T6÷VçB²À¢7FGW3¢f–æ—6„–G2æ–æ6ÇVFW2†—FVÒæ–B’ò&f–æ—6†VB"¢—FVÒç7FGW2À¢f–æ—6†VDC¢f–æ—6„–G2æ–æ6ÇVFW2†—FVÒæ–B’ò&V6÷&DFFR¢—FVÒæf–æ—6†VDBÀ¢Ğ¢¢—FVÒ’À¢&V6÷&G3¢·²–C¢&V6÷&BÒG´FFRææ÷r‚—ÖÂF—FÆS¢&V6÷&EF—FÆRçG&–Ò‚’ÇÂ.KˆjÊKÛşyJ‚"Â—FVÔ–G3¢6VÆV7FVD–G2ÂFFS¢&V6÷&DFFRÒÂââæ7W'&VçBç&V6÷&G5ÒÀ¢Ó°¢Ò“°¢6WEæVÂ†çVÆÂ“°¢6WDVF—F–æu&V6÷&D–B†çVÆÂ“°¢–b‚VF—F–æu&V6÷&D–B’6WEf–Wr‚'FöF’"“°¢Ğ ¢gVæ7F–öâV–6µW6R†–C¢7G&–ær’°¢6öç7BF&vWBÒFFæ—FV×2æf–æB‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–B“°¢–b‚F&vWBÇÂ6å&V6÷&EW6R‡F&vWB’’&WGW&ã°¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–Bò²ââæ—FVÒÂW6T6÷VçC¢—FVÒçF÷FÅW6W2òÖF‚æÖ–â†—FVÒçF÷FÅW6W2Â—FVÒçW6T6÷VçB²’¢—FVÒçW6T6÷VçB²Ò¢—FVÒ’À¢&V6÷&G3¢·²–C¢&V6÷&BÒG´FFRææ÷r‚—ÖÂF—FÆS¢.[ú¾˜	şŠë[ÙR"Â—FVÔ–G3¢¶–EÒÂFFS¢æ÷uF–ÖW7F×‚’ÒÂââæ7W'&VçBç&V6÷&G5ÒÀ¢Ò’“°¢6WD'VÆµ6VÆV7FVD–G2‚†7W'&VçB’Óâ7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’“°¢Ğ ¢gVæ7F–öâFövvÆT'VÆµ6VÆV7FVB†–C¢7G&–ær’°¢6öç7BF&vWBÒFFæ—FV×2æf–æB‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–B“°¢–b‚F&vWBÇÂ6å&V6÷&EW6R‡F&vWB’’&WGW&ã°¢6WD'VÆµ6VÆV7FVD–G2‚†7W'&VçB’Óâ7W'&VçBæ–æ6ÇVFW2†–B’ò7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’¢²ââæ7W'&VçBÂ–EÒ“°¢Ğ ¢gVæ7F–öâ7V&Ö—D'VÆµW6R‚’°¢–b†'VÆµ6VÆV7FVD–G2æÆVæwF‚ÓÓÒ’&WGW&ã°¢6öç7B&V6÷&DFFRÒæ÷uF–ÖW7F×‚“°¢6öç7B6†÷6Vä–G2Ò'VÆµ6VÆV7FVD–G2æf–ÇFW"‚†–B’Óâ°¢6öç7B—FVÒÒFFæ—FV×2æf–æB‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–B“°¢&WGW&â—FVÒbb6å&V6÷&EW6R†—FVÒ“°¢Ò“°¢–b†6†÷6Vä–G2æÆVæwF‚ÓÓÒ’°¢6WD'VÆµ6VÆV7FVD–G2…µÒ“°¢&WGW&ã°¢Ğ¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚†—FVÒ’Óâ6†÷6Vä–G2æ–æ6ÇVFW2†—FVÒæ–B’ò²ââæ—FVÒÂW6T6÷VçC¢—FVÒçF÷FÅW6W2òÖF‚æÖ–â†—FVÒçF÷FÅW6W2Â—FVÒçW6T6÷VçB²’¢—FVÒçW6T6÷VçB²Ò¢—FVÒ’À¢&V6÷&G3¢·²–C¢&V6÷&BÒG´FFRææ÷r‚—ÖÂF—FÆS¢.h›˜xşKÛşyJ‚"Â—FVÔ–G3¢6†÷6Vä–G2ÂFFS¢&V6÷&DFFRÒÂââæ7W'&VçBç&V6÷&G5ÒÀ¢Ò’“°¢6WD'VÆµ6VÆV7FVD–G2…µÒ“°¢Ğ ¢gVæ7F–öâf–æ—6„—FVÒ†–C¢7G&–ær’°¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–@¢ò²ââæ—FVÒÂ7FGW3¢&f–æ—6†VB"ÂW6T6÷VçC¢ÖF‚æÖ‚ƒÂ—FVÒçW6T6÷VçB’Âf–æ—6†VDC¢FöF’‚’Ğ¢¢—FVÒ’À¢Ò’“°¢6WD'VÆµ6VÆV7FVD–G2‚†7W'&VçB’Óâ7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’“°¢Ğ ¢gVæ7F–öâ6†ævUF÷FÅW6W2†–C¢7G&–ær’°¢6öç7B—FVÒÒFFæ—FV×2æf–æB‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–B“°¢–b‚—FVÒ’&WGW&ã°¢6öç7Bç7vW"Òv–æF÷rç&ö×B‚.Z¾Xih¾X[XúşKº^KÛşyJXzjÊûÉ¾yYz›®X‰iKK‹®jÊi[KˆŞzîZé®8""Â—FVÒçF÷FÅW6W2ò7G&–ær†—FVÒçF÷FÅW6W2’¢""“°¢–b†ç7vW"ÓÓÒçVÆÂ’&WGW&ã°¢–b‚ç7vW"çG&–Ò‚’’°¢6WDFF‚†7W'&VçB’Óâ‡²ââæ7W'&VçBÂ—FV×3¢7W'&VçBæ—FV×2æÖ‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–Bò²ââçfÇVRÂF÷FÅW6W3¢VæFVf–æVBÒ¢fÇVR’Ò’“°¢&WGW&ã°¢Ğ¢6öç7BæW‡EF÷FÂÒÖF‚ç&÷VæB„çVÖ&W"†ç7vW"’“°¢–b‚çVÖ&W"æ—4f–æ—FR†æW‡EF÷FÂ’ÇÂæW‡EF÷FÂÂ’&WGW&ã°¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æÖ‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–Bò²ââçfÇVRÂF÷FÅW6W3¢ÖF‚æÖ‚‡fÇVRçW6T6÷VçBÂæW‡EF÷FÂ’Ò¢fÇVR’À¢Ò’“°¢Ğ ¢gVæ7F–öâFVÆWFT—FVÒ†–C¢7G&–ær’°¢6öç7B—FVÒÒFFæ—FV×2æf–æB‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–B“°¢–b‚—FVÒÇÂv–æF÷ræ6öæf—&Ò†zîZé®XŠ™šN(	ÂG¶—FVÒææÖWŞ(	ŞY	~ûÉşy»X[>KÛşyJŠë[Ù^K™şKÉ®Kˆ‹[~‹>i[N8&’’&WGW&ã°¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢—FV×3¢7W'&VçBæ—FV×2æf–ÇFW"‚‡fÇVR’ÓâfÇVRæ–BÓÒ–B’À¢&V6÷&G3¢7W'&VçBç&V6÷&G0¢æÖ‚‡&V6÷&B’Óâ‡²ââç&V6÷&BÂ—FVÔ–G3¢&V6÷&Bæ—FVÔ–G2æf–ÇFW"‚†—FVÔ–B’Óâ—FVÔ–BÓÒ–B’Ò’¢æf–ÇFW"‚‡&V6÷&B’Óâ&V6÷&Bæ—FVÔ–G2æÆVæwF‚â’À¢Ò’“°¢6WD'VÆµ6VÆV7FVD–G2‚†7W'&VçB’Óâ7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRÓÒ–B’“°¢Ğ ¢gVæ7F–öâFVÆWFT&–ÆÂ†–C¢7G&–ær’°¢6öç7B&–ÆÂÒFFæ&–ÆÇ2æf–æB‚‡fÇVR’ÓâfÇVRæ–BÓÓÒ–B“°¢–b‚&–ÆÂÇÂv–æF÷ræ6öæf—&Ò†zîZé®XŠ™šN(	ÂG¶&–ÆÂææÖWŞ(	ŞY	~ûÉö’’&WGW&ã°¢6WDFF‚†7W'&VçB’Óâ‡²ââæ7W'&VçBÂ&–ÆÇ3¢7W'&VçBæ&–ÆÇ2æf–ÇFW"‚‡fÇVR’ÓâfÇVRæ–BÓÒ–B’Ò’“°¢Ğ ¢gVæ7F–öâVF—D&–ÆÂ†&–ÆÃ¢WF–Æ—G”&–ÆÂ’°¢6WDVF—F–æt&–ÆÄ–B†&–ÆÂæ–B“°¢6WD&–ÆÄæÖR†&–ÆÂææÖR“°¢6WD&–ÆÄÖ÷VçB…7G&–ær†&–ÆÂæÖ÷VçB’“°¢6WD&–ÆÄÖöFR†&–ÆÄÖöFTöb†&–ÆÂ’“°¢6WD&–ÆÄFFR†FFT¶W’†&–ÆÂæFFR’“°¢6WD&–ÆÅ7F'DFFR†&–ÆÅ7F'B†&–ÆÂ’“°¢6WD&–ÆÄVæDFFR†&–ÆÄVæB†&–ÆÂ’ÇÂFFT¶W’†&–ÆÂæFFR’“°¢6WD&–ÆÄ÷Væ–æt&Ææ6R…7G&–ær†&–ÆÂæ÷Væ–æt&Ææ6Róò’“°¢6WD&–ÆÅ&VÖ–æ–æt&Ææ6R‡G—Vöb&–ÆÂç&VÖ–æ–æt&Ææ6RÓÓÒ&çVÖ&W""ò7G&–ær†&–ÆÂç&VÖ–æ–æt&Ææ6R’¢""“°¢6WD&–ÆÄ&Ææ6TFFR†&–ÆÂæ&Ææ6TFFRòFFT¶W’†&–ÆÂæ&Ææ6TFFR’¢FöF’‚’“°¢6WEæVÂ‚&&–ÆÂ"“°¢Ğ ¢gVæ7F–öâ6fT&–ÆÂ†WfVçC¢f÷&ÔWfVçCÄ…DÔÄf÷&ÔVÆVÖVçCâ’°¢WfVçBç&WfVçDFVfVÇB‚“°¢6öç7BÖ÷VçBÒçVÖ&W"†&–ÆÄÖ÷VçB“°¢–b‚&–ÆÄæÖRçG&–Ò‚’ÇÂÖ÷VçBÃÒ’&WGW&ã°¢–b†&–ÆÄÖöFRÓÓÒ'÷7G–B"bb&–ÆÄVæDFFRÂ&–ÆÅ7F'DFFR’&WGW&ã°¢6öç7B†4&Ææ6RÒ&–ÆÄÖöFRÓÓÒ'&W–B"bb&–ÆÅ&VÖ–æ–æt&Ææ6RçG&–Ò‚’ÓÒ"#°¢6öç7BæW‡D&–ÆÃ¢WF–Æ—G”&–ÆÂÒ°¢–C¢VF—F–æt&–ÆÄ–Bóò&–ÆÂÒG´FFRææ÷r‚—ÖÀ¢æÖS¢&–ÆÄæÖRçG&–Ò‚’À¢Ö÷VçBÀ¢FFS¢&–ÆÄFFRÀ¢ÖöFS¢&–ÆÄÖöFRÀ¢F—3¢&–ÆÄÖöFRÓÓÒ'÷7G–B"ò–æ6ÇW6—fTF—2†&–ÆÅ7F'DFFRÂ&–ÆÄVæDFFR’¢††4&Ææ6Rò–æ6ÇW6—fTF—2†&–ÆÄFFRÂ&–ÆÄ&Ææ6TFFR’¢’À¢7F'DFFS¢&–ÆÄÖöFRÓÓÒ'÷7G–B"ò&–ÆÅ7F'DFFR¢VæFVf–æVBÀ¢VæDFFS¢&–ÆÄÖöFRÓÓÒ'÷7G–B"ò&–ÆÄVæDFFR¢VæFVf–æVBÀ¢÷Væ–æt&Ææ6S¢&–ÆÄÖöFRÓÓÒ'&W–B"òÖF‚æÖ‚ƒÂçVÖ&W"†&–ÆÄ÷Væ–æt&Ææ6R’ÇÂ’¢VæFVf–æVBÀ¢&VÖ–æ–æt&Ææ6S¢†4&Ææ6RòÖF‚æÖ‚ƒÂçVÖ&W"†&–ÆÅ&VÖ–æ–æt&Ææ6R’’¢VæFVf–æVBÀ¢&Ææ6TFFS¢†4&Ææ6Rò&–ÆÄ&Ææ6TFFR¢VæFVf–æVBÀ¢Ó°¢6WDFF‚†7W'&VçB’Óâ‡°¢ââæ7W'&VçBÀ¢&–ÆÇ3¢VF—F–æt&–ÆÄ–@¢ò7W'&VçBæ&–ÆÇ2æÖ‚†&–ÆÂ’Óâ&–ÆÂæ–BÓÓÒVF—F–æt&–ÆÄ–BòæW‡D&–ÆÂ¢&–ÆÂ¢¢¶æW‡D&–ÆÂÂââæ7W'&VçBæ&–ÆÇ5ÒÀ¢Ò’“°¢6WEæVÂ†çVÆÂ“°¢6WDVF—F–æt&–ÆÄ–B†çVÆÂ“°¢6WEf–Wr‚&ÆVFvW""“°¢6WDÆVFvW%F"‚&&–ÆÇ2"“°¢Ğ ¢gVæ7F–öâ—FVÔ'”–B†–C¢7G&–ær’°¢&WGW&âFFæ—FV×2æf–æB‚†—FVÒ’Óâ—FVÒæ–BÓÓÒ–B“°¢Ğ ¢gVæ7F–öâæf–vFR†æW‡Ef–Ws¢f–Wr’°¢6WEf–Wr†æW‡Ef–Wr“°¢v–æF÷rç67&öÆÅFò‡²F÷¢Â&V†f–÷#¢'6Öö÷F‚"Ò“°¢Ğ ¢gVæ7F–öâÖ÷fT6ÆVæF$ÖöçF‚†öfg6WC¢çVÖ&W"’°¢6öç7BæW‡BÒæWrFFR†6ÆVæF$ÖöçF‚ævWDgVÆÅ–V"‚’Â6ÆVæF$ÖöçF‚ævWDÖöçF‚‚’²öfg6WBÂ“°¢6WD6ÆVæF$ÖöçF‚†æW‡B“°¢6öç7B7W'&VçBÒæWrFFR‚“°¢6öç7B—47W'&VçDÖöçF‚ÒæW‡BævWDgVÆÅ–V"‚’ÓÓÒ7W'&VçBævWDgVÆÅ–V"‚’bbæW‡BævWDÖöçF‚‚’ÓÓÒ7W'&VçBævWDÖöçF‚‚“°¢6WE6VÆV7FVDFFR†—47W'&VçDÖöçF‚òFöF’‚’¢FFT¶W’†æW‡B’“°¢Ğ ¢&WGW&â€¢ÆÖ–â6Æ74æÖSÒ&×6†VÆÂ#à¢Æ6–FR6Æ74æÖSÒ'6–FV&"#à¢Æ'WGFöâ6Æ74æÖSÒ&'&æB"G—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚'FöF’"—Ò&–ÖÆ&VÃÒ.i®i®šinšR#à¢Ç7â6Æ74æÖSÒ&'&æBÖÖ&²#îi£Â÷7ãà¢Ç7ããÆ#îi®i£Âö#ãÇ6ÖÆÃîyJ‹ø~h˜ŞzésÂ÷6ÖÆÃãÂ÷7ãà¢Âö'WGFöãà ¢Ææb6Æ74æÖSÒ'6–FRÖæb"&–ÖÆ&VÃÒ.K‹¾ŠhX©şˆ;Ò#à¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ'FöF’"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚'FöF’"—ÓãÇ7ãî(È#Â÷7ããÆ#îiz^[‹ƒÂö#ãÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ&—FV×2"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚&—FV×2"—ÓãÇ7ãî)jÂ÷7ããÆ#î{Úîxš™{CÂö#ãÆVÓç¶7F—fT—FV×2æÆVæwF‡ÓÂöVÓãÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ&ÆVFvW""ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚&ÆVFvW""—ÓãÇ7ãî(šÂ÷7ããÆ#îyIşkK¾{óÂö#ãÂö'WGFöãà¢Âöæcà ¢ÆF—b6Æ74æÖSÒ'6–FRÖæ÷FR#à¢Ç7ãîK¸®iz^[şŠêÂ÷7ãà¢Ç7G&öæsç¶ÖöæW’†F–Ç”&–ÆÇ2—ÓÂ÷7G&öæsà¢Ç6ÖÆÃîkNyK^zØYiÉş[È™HòZJ“Â÷6ÖÆÃà¢ÂöF—cà¢Âö6–FSà ¢Ç6V7F–öâ6Æ74æÖSÒ&×7FvR#à¢Æ†VFW"6Æ74æÖSÒ&Ö†VFW"#à¢ÆF—cà¢Çç·f–WrÓÓÒ'FöF’"ò.K¸®ZJK™şzé~[é~iˆîy›Ò"¢f–WrÓÓÒ&—FV×2"ò.‹ùYÊhZ.hZ.KÛşyJ‚"¢.jøşKˆzÉN˜;ŞiÈXë¾ZHB'ÓÂ÷à¢Æƒç·f–WrÓÓÒ'FöF’"ò.iz^[‹‚"¢f–WrÓÓÒ&—FV×2"ò.{Úîxš™{B"¢.yIşkK¾{ò'ÓÂöƒà¢ÂöF—cà¢Âö†VFW#à ¢ÆF—b6Æ74æÖSÒ'f–WrÖg&ÖR"¶W“×·f–WwÓà¢·f–WrÓÓÒ'FöF’"bb€¢ÆF—b6Æ74æÖSÒ'FöF’×f–Wr#à¢Ç6V7F–öâ6Æ74æÖSÒ'V–6²×&V6÷&BÖ6&B#à¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ÷VåæVÂ‚'&V6÷&B"—ÓãÇ7ãî)É3Â÷7ãîŠë[Ù^iÊÎjÊKÛşyJƒÂö'WGFöãà¢ÆF—cãÇ7G&öæsç¶7F—fT—FV×2æÆVæwF‡ÓÂ÷7G&öæsãÇ7ãîj~jÚ>YÊKÛşyJƒÂ÷7ããÂöF—cà¢Â÷6V7F–öãà ¢Ç6V7F–öâ6Æ74æÖSÒ&ÖWG&–2Öw&–B"&–ÖÆ&VÃÒ.Šë‹Jnjh.XkR#à¢Æ'F–6ÆSãÇ7ãîK¸ŞYÊkX‹ÚÃÂ÷7ããÇ7G&öæsç¶ÖöæW’†7F—fUfÇVR—ÓÂ÷7G&öæsãÇ6ÖÆÃç¶7F—fT—FV×2æÆVæwF‡Òj~K‰ÎŠ[ş‹ùYÊyJƒÂ÷6ÖÆÃãÂö'F–6ÆSà¢Æ'F–6ÆSãÇ7ãî[{.{¸ş[Ù.j3Â÷7ããÇ7G&öæsç¶ÖöæW’‡6WGFÆVEfÇVR—ÓÂ÷7G&öæsãÇ6ÖÆÃç¶f–æ—6†VD—FV×2æÆVæwF‡Òj~[{.[Ù.j3Â÷6ÖÆÃãÂö'F–6ÆSà¢Æ'F–6ÆSãÇ7ãî[^Zëniz^[‹ƒÂ÷7ããÇ7G&öæsç¶ÖöæW’†F–Ç”&–ÆÇ2—ÓÂ÷7G&öæsãÇ6ÖÆÃî[›>YØ~jøşZJ“Â÷6ÖÆÃãÂö'F–6ÆSà¢Â÷6V7F–öãà ¢Ç6V7F–öâ6Æ74æÖSÒ'7W&f6RÖ6&BW6vRÖ6&B#à¢ÆF—b6Æ74æÖSÒ&6&BÖ†VF–ær#à¢ÆF—cãÇ7ãîjøşjÊKÛşyJ˜;ŞKÉ®yYYÊ‹ù˜xÃÂ÷7ããÆƒ3îiÈ‹ùKÛşyJƒÂöƒ3ãÂöF—cà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ²6WDÆVFvW%F"‚'&V6÷&G2"“²æf–vFR‚&ÆVFvW""“²×Óîiú^yÈ¾XZ˜:ƒÂö'WGFöãà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ'&V6÷&BÖf–ÇFW'2"&–ÖÆ&VÃÒ.KÛşyJŠë[Ù^iz^iÉşˆÈ>Y»B#à¢ÆF—b&öÆSÒ&w&÷W"&–ÖÆ&VÃÒ.[ú¾hÛ~iz^iÉşˆÈ>Y»B#à¢Æ'WGFöâ6Æ74æÖS×·&V6VçE&ævRÓÓÒ'FöF’"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WE&V6VçE&ævR‚'FöF’"—ÓîK¸®izSÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·&V6VçE&ævRÓÓÒ'vVV²"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WE&V6VçE&ævR‚'vVV²"—ÓîiÊÎYƒÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·&V6VçE&ævRÓÓÒ&ÖöçF‚"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WE&V6VçE&ævR‚&ÖöçF‚"—ÓîiÊÎiÈƒÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·&V6VçE&ævRÓÓÒ'&Wf–÷W2"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WE&V6VçE&ævR‚'&Wf–÷W2"—ÓîKˆ®iÈƒÂö'WGFöãà¢ÂöF—cà¢Ç6VÆV7B&–ÖÆ&VÃÒ.˜hºiÈK»Ò"fÇVS×·&V6VçE&ævRÓÓÒ&7W7FöÒ"ò&V6VçDÖöçF‚¢"'Òöä6†ævS×²†WfVçB’Óâ²–b†WfVçBçF&vWBçfÇVR’²6WE&V6VçDÖöçF‚†WfVçBçF&vWBçfÇVR“²6WE&V6VçE&ævR‚&7W7FöÒ"“²Ò×Óà¢Æ÷F–öâfÇVSÒ"#î˜hºiÈK»ÓÂö÷F–öãà¢¶f–Æ&ÆU&V6÷&DÖöçF‡2æÖ‚†ÖöçF‚’ÓâÆ÷F–öâfÇVS×¶ÖöçF‡Ò¶W“×¶ÖöçF‡Óç¶ÖöçF„Æ&VÂ†ÖöçF‚—ÓÂö÷F–öãâ—Ğ¢Â÷6VÆV7Cà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ'W6vRÖÆ—7B#à¢·&V6VçE&V6÷&G2ç6Æ–6RƒÂb’æÖ‚‡&V6÷&B’Óâ°¢6öç7B&V6÷&D—FV×2Ò&V6÷&Bæ—FVÔ–G2æÖ‚†–B’Óâ—FVÔ'”–B†–B’’æf–ÇFW"‚†—FVÒ“¢—FVÒ—27Fö6´—FVÒÓâ&ööÆVâ†—FVÒ’“°¢6öç7BW6vUFW‡BÒ&V6÷&D—FV×2æÆVæwF‚ÓÓÒ¢ò[{.KÛşyJ‚G·&V6÷&D—FV×5³ÒçW6T6÷VçGÒjÊ ¢¢&V6÷&D—FV×2æÆVæwF‚â¢òKÛşyJjÊi[ûÉ¢G·&V6÷&D—FV×2æÖ‚†—FVÒ’ÓâG¶—FVÒææÖWÒG¶—FVÒçW6T6÷VçGÒjÊ’æ¦ö–â‚"+r"—Ö ¢¢.xšY8[{.z{¾™šB#°¢&WGW&â€¢Æ'F–6ÆR¶W“×·&V6÷&Bæ–GÓà¢ÇF–ÖSãÆ#ç·&V6÷&DF’‡&V6÷&BæFFR—ÓÂö#ãÇ7ãç·&V6÷&EF–ÖR‡&V6÷&BæFFR—ÓÂ÷7ããÂ÷F–ÖSà¢ÆF—cãÆƒCç·&V6÷&D—FV×2æÖ‚†—FVÒ’Óâ—FVÒææÖR’æ¦ö–â‚.8"’ÇÂ.xšY8[{.z{¾™šB'ÓÂöƒCãÇç·W6vUFW‡GÓÂ÷ãÂöF—cà¢ÆF—b6Æ74æÖSÒ'W6vR×&÷rÖ7F–öç2#ãÆ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâVF—E&V6÷&B‡&V6÷&B—Óî{Én‹éÂö'WGFöããÂöF—cà¢Âö'F–6ÆSà¢“°¢Ò—Ğ¢·&V6VçE&V6÷&G2æÆVæwF‚ÓÓÒbbÆF—b6Æ74æÖSÒ'W6vRÖV×G’#î‹ùKŠ®i{n™{Një^‹ùk*iÈKÛşyJŠë[ÙSÂöF—cçĞ¢ÂöF—cà¢Â÷6V7F–öãà¢ÂöF—cà¢—Ğ ¢·f–WrÓÓÒ&—FV×2"bb€¢ÆF—b6Æ74æÖSÒ&—FV×2×f–Wr#à¢ÆF—b6Æ74æÖSÒ&–çfVçF÷'’×FööÆ&"#à¢¶'VÆµ6VÆV7FVD–G2æÆVæwF‚âbbÆ'WGFöâ6Æ74æÖSÒ&'VÆ²×7V&Ö—B"G—SÒ&'WGFöâ"öä6Æ–6³×·7V&Ö—D'VÆµW6WÓî)É2hùKªNKÛşyJûÈ‡¶'VÆµ6VÆV7FVD–G2æÆVæwF‡ŞûÈ“Âö'WGFöãçĞ¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ÷VåæVÂ‚&–×÷'B"—ÓãÇ7ãî)j3Â÷7ãâZûÎXZ^Šê.XÙ^hŠ®Y»ãÂö'WGFöãà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ÷VåæVÂ‚&—FVÒ"—ÓãÇ7ãîûÈ³Â÷7ãâk{¾XªxšY8Âö'WGFöãà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ&–çfVçF÷'’Öw&–B#à¢¶7F—fT—FV×2æÖ‚†—FVÒ’Óâ€¢Æ'F–6ÆR6Æ74æÖS×¶–çfVçF÷'’Ö6&B6ö×7BÖ–çfVçF÷'’Ö6&BG¶'VÆµ6VÆV7FVD–G2æ–æ6ÇVFW2†—FVÒæ–B’ò&'VÆ²×6VÆV7FVB"¢"'ÖÒ¶W“×¶—FVÒæ–GÓà¢Æ'WGFöâ6Æ74æÖSÒ&'VÆ²Ö6†V6²"G—SÒ&'WGFöâ"&–ÖÆ&VÃ×¶˜hº’G¶—FVÒææÖWÖÒ&–×&W76VC×¶'VÆµ6VÆV7FVD–G2æ–æ6ÇVFW2†—FVÒæ–B—ÒF—6&ÆVC×²6å&V6÷&EW6R†—FVÒ—Òöä6Æ–6³×²‚’ÓâFövvÆT'VÆµ6VÆV7FVB†—FVÒæ–B—Óà¢¶'VÆµ6VÆV7FVD–G2æ–æ6ÇVFW2†—FVÒæ–B’ò.)É2"¢"'Ğ¢Âö'WGFöãà¢Ç7â6Æ74æÖS×¶—FVÒÖvÇ—‚Æ&vRG¶6FVv÷'”6Æ72†—FVÒæ6FVv÷'’—ÖÓç¶—FVÒææÖRç6Æ–6RƒÂ—ÓÂ÷7ãà¢ÆF—b6Æ74æÖSÒ&–çfVçF÷'’ÖÖ–â#à¢ÆF—b6Æ74æÖSÒ&–çfVçF÷'’ÖæÖRÖÆ–æR#à¢Æƒ3ç¶—FVÒææÖWÓÂöƒ3à¢Ç7â6Æ74æÖSÒ'VæF–ær×Fr#ç¶—FVÒçF÷FÅW6W2ò†—FVÒçW6T6÷VçBãÒ—FVÒçF÷FÅW6W2ò.jÊi[[{.kº"¢XšKÙ’G¶—FVÒçF÷FÅW6W2Ò—FVÒçW6T6÷VçGÒjÊ’¢†—FVÒçW6T6÷VçBÓÓÒò.zØ[è^KÛşyJ‚"¢.KÛşyJKŠÒ"—ÓÂ÷7ãà¢ÂöF—cà¢Ç7â6Æ74æÖSÒ&—FVÒÖÖWF#çµ¶—FVÒç6÷W&6RÂ—FVÒæ6FVv÷'’Â—FVÒç7V5Òæf–ÇFW"„&ööÆVâ’æ¦ö–â‚"+r"—ÓÂ÷7ãà¢ÆF—b6Æ74æÖSÒ&—FVÒ×7VÖÖ'’#à¢Ç7G&öæsç¶ÖöæW’†—FVÒæÖ÷VçB—ÓÂ÷7G&öæsà¢Ç7ãç¶—FVÒçF÷FÅW6W2ò[{.yJ‚G¶—FVÒçW6T6÷VçGÒòG¶—FVÒçF÷FÅW6W7ÒjÊ¢[{.KÛşyJ‚G¶—FVÒçW6T6÷VçGÒjÊÓÂ÷7ãà¢¶—FVÒçF÷FÅW6W2òÇ7ãç¶ÖöæW’†—FVÒæÖ÷VçBò—FVÒçF÷FÅW6W2—ÒòjÊÂ÷7ãâ¢—FVÒçW6T6÷VçBâbbÇ7ãîš(NŠê¶ÖöæW’†—FVÒæÖ÷VçBò—FVÒçW6T6÷VçB—ÒòjÊÂ÷7ãçĞ¢ÂöF—cà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ&–çfVçF÷'’Ö6öçG&öÇ2#à¢Æ'WGFöâ6Æ74æÖSÒ'W6RÖ'WGFöâ"G—SÒ&'WGFöâ"F—6&ÆVC×²6å&V6÷&EW6R†—FVÒ—Òöä6Æ–6³×²‚’ÓâV–6µW6R†—FVÒæ–B—Óç¶6å&V6÷&EW6R†—FVÒ’ò.Šë[Ù^KÛşyJ‚"¢.[{.‹ëîjÊi['ÓÂö'WGFöãà¢ÆFWF–Ç26Æ74æÖSÒ&Ö÷&RÖÖVçR#à¢Ç7VÖÖ'’&–ÖÆ&VÃ×¶zêynûÉ¢G¶—FVÒææÖWÖÓîzêycÂ÷7VÖÖ'“à¢ÆF—cà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6†ævUF÷FÅW6W2†—FVÒæ–B—Óç¶—FVÒçF÷FÅW6W2ò.KúîiKh¾jÊi["¢.Šëî{Úîh¾jÊi['ÓÂö'WGFöãà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâf–æ—6„—FVÒ†—FVÒæ–B—ÓîyJZèÎ{¹>zésÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖSÒ&FVÆWFRÖ7F–öâ"G—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâFVÆWFT—FVÒ†—FVÒæ–B—ÓîXŠ™šNxšY8Âö'WGFöãà¢ÂöF—cà¢ÂöFWF–Ç3à¢ÂöF—cà¢Âö'F–6ÆSà¢’—Ğ¢¶7F—fT—FV×2æÆVæwF‚ÓÓÒbbÆF—b6Æ74æÖSÒ&V×G’Ö6&B#ãÇ7ãî)x³Â÷7ããÆ#î{Úîxš™{Ni¨.i{niŠşz›®y¨CÂö#ãÇ6ÖÆÃîk{¾KˆK»nK‰ÎŠ[şûÈÎ[XúşKº^[ÈZx¾Šë[Ù^jøşjÊKÛşyJ8#Â÷6ÖÆÃãÂöF—cçĞ¢ÂöF—cà¢ÂöF—cà¢—Ğ ¢·f–WrÓÓÒ&ÆVFvW""bb€¢ÆF—b6Æ74æÖSÒ&ÆVFvW"×f–Wr#à¢Ç6V7F–öâ6Æ74æÖSÒ&ÆVFvW"×7VÖÖ'’#à¢ÆF—cãÇ7ãîXZ˜:[{.zé~kˆSÂ÷7ããÇ7G&öæsç¶ÖöæW’‡6WGFÆVEfÇVR—ÓÂ÷7G&öæsãÂöF—cà¢ÆF—cãÇ7ãîyYKˆ¾y¨NKÛşyJŠë[ÙSÂ÷7ããÇ7G&öæsç¶FFç&V6÷&G2æÆVæwF‡ÓÇ6ÖÆÃâY¹ãÂ÷6ÖÆÃãÂ÷7G&öæsãÂöF—cà¢ÆF—cãÇ7ãîY»®Zé®[È™HòZJ“Â÷7ããÇ7G&öæsç¶ÖöæW’†F–Ç”&–ÆÇ2—ÓÂ÷7G&öæsãÂöF—cà¢Â÷6V7F–öãà ¢ÆF—b6Æ74æÖSÒ'6VvÖVçFVB"&öÆSÒ'F&Æ—7B"&–ÖÆ&VÃÒ.yIşkK¾{şXˆn{²#à¢Æ'WGFöâ6Æ74æÖS×¶ÆVFvW%F"ÓÓÒ'&V6÷&G2"ò&7F—fR"¢"'Ò&öÆSÒ'F""G—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WDÆVFvW%F"‚'&V6÷&G2"—ÓîiÈXècÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×¶ÆVFvW%F"ÓÓÒ'6WGFÆVB"ò&7F—fR"¢"'Ò&öÆSÒ'F""G—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WDÆVFvW%F"‚'6WGFÆVB"—Óî[{.[Ù.j3Âö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×¶ÆVFvW%F"ÓÓÒ&&–ÆÇ2"ò&7F—fR"¢"'Ò&öÆSÒ'F""G—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WDÆVFvW%F"‚&&–ÆÇ2"—Óî[^Zën‹JnXÙSÂö'WGFöãà¢ÂöF—cà ¢¶ÆVFvW%F"ÓÓÒ'&V6÷&G2"bb€¢Ç6V7F–öâ6Æ74æÖSÒ&6ÆVæF"×æVÂ#à¢ÆF—b6Æ74æÖSÒ&6ÆVæF"Ö†VB#à¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâÖ÷fT6ÆVæF$ÖöçF‚‚Ó—Ò&–ÖÆ&VÃÒ.Kˆ®KŠ®iÈ‚#î(“Âö'WGFöãà¢ÆF—cãÇ7ãîyIşkK¾iÈXècÂ÷7ããÆƒ#ç¶6ÆVæF$ÖöçF‚ævWDgVÆÅ–V"‚—Ş[›B¶6ÆVæF$ÖöçF‚ævWDÖöçF‚‚’²ŞiÈƒÂöƒ#ãÂöF—cà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâÖ÷fT6ÆVæF$ÖöçF‚ƒ—Ò&–ÖÆ&VÃÒ.Kˆ¾KŠ®iÈ‚#î(£Âö'WGFöãà¢ÂöF—cà ¢ÆF—b6Æ74æÖSÒ&6ÆVæF"×vVV¶F—2"&–Ö†–FFVãÒ'G'VR#à¢µ²~KˆrÂ~K¨ÂrÂ~Kˆ’rÂ~Y¹²rÂ~K©BrÂ~XZÒrÂ~izRuÒæÖ‚†F’’ÓâÇ7â¶W“×¶F—Óç¶F—ÓÂ÷7ãâ—Ğ¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ&6ÆVæF"Öw&–B#à¢¶6ÆVæF$6VÆÇ2æÖ‚†¶W’Â–æFW‚’Óâ¶W’ò€¢Æ'WGFöâ6Æ74æÖS×¶G·6VÆV7FVDFFRÓÓÒ¶W’ò'6VÆV7FVB"¢"'ÒG¶¶W’ÓÓÒFöF’‚’ò'FöF’"¢"'ÖÒG—SÒ&'WGFöâ"¶W“×¶¶W—Òöä6Æ–6³×²‚’Óâ6WE6VÆV7FVDFFR†¶W’—Óà¢Æ#ç´çVÖ&W"†¶W’ç6Æ–6R‚Ó"’—ÓÂö#à¢²†6ÆVæF%F÷FÇ5¶¶W•ÓòæÆÆö6FVBóò’âbbÇ7â6Æ74æÖSÒ&6ÆVæF"ÖÆÆö6FVB#îXˆb·6†÷'DÖöæW’†6ÆVæF%F÷FÇ5¶¶W•ÒæÆÆö6FVB—ÓÂ÷7ãçĞ¢²†6ÆVæF%F÷FÇ5¶¶W•Óòç–Bóò’âbbÇ7â6Æ74æÖSÒ&6ÆVæF"×–B#îK¹‚·6†÷'DÖöæW’†6ÆVæF%F÷FÇ5¶¶W•Òç–B—ÓÂ÷7ãçĞ¢²†6ÆVæF%F÷FÇ5¶¶W•ÓòçVæF–æróò’âbbÇ6ÖÆÃç¶6ÆVæF%F÷FÇ5¶¶W•ÒçVæF–æwÒzÉN[è^{¹>zésÂ÷6ÖÆÃçĞ¢Âö'WGFöãà¢’¢Æ’¶W“×¶&Ææ²ÒG¶–æFW‡ÖÒóâ—Ğ¢ÂöF—cà ¢ÆF—b6Æ74æÖSÒ&6ÆVæF"ÖÆVvVæB#ãÇ7ããÆ’óî[Ù>ZJXˆni£Â÷7ããÇ7ããÆ’óîZéî™˜^iJşK¹ƒÂ÷7ããÂöF—cà ¢ÆF—b6Æ74æÖSÒ&F’ÖFWF–Â#à¢ÆF—b6Æ74æÖSÒ&F’ÖFWF–ÂÖ†VB#à¢ÆF—cãÇ7ãç·6VÆV7FVDFFRç&WÆ6TÆÂ‚rÒrÂrâr—ÓÂ÷7ããÆƒ3î[Ù>iz^iˆî{¸cÂöƒ3ãÂöF—cà¢ÆF—b6Æ74æÖSÒ&F’×F÷FÇ2#ãÇ7ãîXˆni£Ç7G&öæsç¶ÖöæW’‡6VÆV7FVEF÷FÇ2æÆÆö6FVB—ÓÂ÷7G&öæsãÂ÷7ããÇ7ãîiJşK¹ƒÇ7G&öæsç¶ÖöæW’‡6VÆV7FVEF÷FÇ2ç–B—ÓÂ÷7G&öæsãÂ÷7ããÂöF—cà¢ÂöF—cà ¢ÆF—b6Æ74æÖSÒ&F’ÖFWF–ÂÖw&–B#à¢ÆF—cà¢ÆƒCî[Ù>ZJXˆni£ÂöƒCà¢·6VÆV7FVE&V6÷&G2æÖ‚‡&V6÷&B’Óâ°¢6öç7B6WGFÆVE'G2Ò&V6÷&Bæ—FVÔ–G2æÖ‚†–B’Óâ—FVÔ'”–B†–B’’æf–ÇFW"‚†—FVÒ“¢—FVÒ—27Fö6´—FVÒÓâ&ööÆVâ†—FVÒ’“°¢6öç7BÆÆö6FVBÒ6WGFÆVE'G2ç&VGV6R‚‡7VÒÂ—FVÒ’Óâ7VÒ²—FVÕ6†&R†—FVÒ’Â“°¢6öç7BVæF–ærÒ6WGFÆVE'G2ç6öÖR‚†—FVÒ’Óâ—FVÕ6†&R†—FVÒ’ÓÓÒ“°¢&WGW&âÆ'F–6ÆR¶W“×·&V6÷&Bæ–GÓãÆF—cãÆ#ç·&V6÷&BçF—FÆWÓÂö#ãÇ6ÖÆÃç·&V6÷&EF–ÖR‡&V6÷&BæFFR—Ò+r·6WGFÆVE'G2æÖ‚†—FVÒ’Óâ—FVÒææÖR’æ¦ö–â‚~8r—ÓÂ÷6ÖÆÃãÂöF—cãÇ7G&öæsç·VæF–ærò†ÆÆö6FVBâòG¶ÖöæW’†ÆÆö6FVB—Ò²[è^{¹>zév¢.[è^{¹>zér"’¢ÖöæW’†ÆÆö6FVB—ÓÂ÷7G&öæsãÂö'F–6ÆSã°¢Ò—Ğ¢¶FFæ&–ÆÇ2æf–ÇFW"‚†&–ÆÂ’Óâ&–ÆÄ6÷fW'4FFR†&–ÆÂÂ6VÆV7FVDFFR’’æÖ‚†&–ÆÂ’Óâ€¢Æ'F–6ÆR¶W“×¶6†&RÒG¶&–ÆÂæ–GÖÓãÆF—cãÆ#ç¶&–ÆÂææÖWÓÂö#ãÇ6ÖÆÃç¶&–ÆÄÖöFTöb†&–ÆÂ’ÓÓÒ'÷7G–B"ò.‹JniÉşŠ^zér"¢.KÙš)Şkhˆ	r'Ò+rzÊÂ´ÖF‚ç&÷VæB‚†FFTg&öÔ¶W’‡6VÆV7FVDFFR’ævWEF–ÖR‚’ÒFFTg&öÔ¶W’†&–ÆÅ7F'B†&–ÆÂ’’ævWEF–ÖR‚’’òƒcC’²ÒZJ“Â÷6ÖÆÃãÂöF—cãÇ7G&öæsç¶ÖöæW’†&–ÆÄF–Ç•6†&R†&–ÆÂ’óò—ÓÂ÷7G&öæsãÂö'F–6ÆSà¢’—Ğ¢¶FFæ&–ÆÇ2æf–ÇFW"‚†&–ÆÂ’Óâ&–ÆÄÖöFTöb†&–ÆÂ’ÓÓÒ'&W–B"bb&–ÆÄF–Ç•6†&R†&–ÆÂ’ÓÓÒçVÆÂbbFFT¶W’†&–ÆÂæFFR’ÓÓÒ6VÆV7FVDFFR’æÖ‚†&–ÆÂ’ÓâÆ'F–6ÆR¶W“×¶VæF–ærÒG¶&–ÆÂæ–GÖÓãÆF—cãÆ#ç¶&–ÆÂææÖWÓÂö#ãÇ6ÖÆÃîzØ[è^i»NikyK^‹KKÙš)ÓÂ÷6ÖÆÃãÂöF—cãÇ7G&öæsî[è^{¹>zésÂ÷7G&öæsãÂö'F–6ÆSâ—Ğ¢·6VÆV7FVE&V6÷&G2æÆVæwF‚ÓÓÒbbFFæ&–ÆÇ2æf–ÇFW"‚†&–ÆÂ’Óâ&–ÆÄ6÷fW'4FFR†&–ÆÂÂ6VÆV7FVDFFR’ÇÂ†&–ÆÄÖöFTöb†&–ÆÂ’ÓÓÒ'&W–B"bb&–ÆÄF–Ç•6†&R†&–ÆÂ’ÓÓÒçVÆÂbbFFT¶W’†&–ÆÂæFFR’ÓÓÒ6VÆV7FVDFFR’’æÆVæwF‚ÓÓÒbbÇî[Ù>ZJk*iÈXˆni®Šë[ÙSÂ÷çĞ¢ÂöF—cà ¢ÆF—cà¢ÆƒCîZéî™˜^iJşK¹ƒÂöƒCà¢·6VÆV7FVEW&6†6W2æÖ‚†—FVÒ’ÓâÆ'F–6ÆR¶W“×¶—FVÒæ–GÓãÆF—cãÆ#ç¶—FVÒææÖWÓÂö#ãÇ6ÖÆÃç¶—FVÒæ6FVv÷'—ÓÂ÷6ÖÆÃãÂöF—cãÇ7G&öæsç¶ÖöæW’†—FVÒæÖ÷VçB—ÓÂ÷7G&öæsãÂö'F–6ÆSâ—Ğ¢·6VÆV7FVD&–ÆÇ2æÖ‚†&–ÆÂ’ÓâÆ'F–6ÆR¶W“×¶&–ÆÂæ–GÓãÆF—cãÆ#ç¶&–ÆÂææÖWÓÂö#ãÇ6ÖÆÃç¶&–ÆÄÖöFTöb†&–ÆÂ’ÓÓÒ'÷7G–B"ò.‹JnXÙ^iJşK¹‚"¢.yK^‹KXX^XÂ'ÓÂ÷6ÖÆÃãÂöF—cãÇ7G&öæsç¶ÖöæW’†&–ÆÂæÖ÷VçB—ÓÂ÷7G&öæsãÂö'F–6ÆSâ—Ğ¢·6VÆV7FVEW&6†6W2æÆVæwF‚ÓÓÒbb6VÆV7FVD&–ÆÇ2æÆVæwF‚ÓÓÒbbÇî[Ù>ZJk*iÈZéî™˜^iJşK¹ƒÂ÷çĞ¢m¢G§²ÚîÆ­yĞ         </div>
                    </div>
                  </div>
                </section>
              )}

              {ledgerTab === "settled" && (
                <section className="ledger-list settled-list">
                  {finishedItems.map((item) => (
                    <article key={item.id}>
                      <span className="settled-check">âœ“</span>
                      <div><h3>{item.name}</h3><p>{money(item.amount)} Ã· {item.totalUses ?? item.useCount} æ¬¡</p></div>
                      <div className="settled-side"><strong>{money(itemShare(item))}<small>/æ¬¡</small></strong><button type="button" onClick={() => deleteItem(item.id)}>åˆ é™¤</button></div>
                    </article>
                  ))}
                  {finishedItems.length === 0 && <div className="empty-card"><span>âœ“</span><b>è¿˜æ²¡æœ‰å½’æ¡£çš„ç‰©å“</b><small>ç”¨å®Œç»“ç®—åï¼Œç»“æœä¼šæ”¶åœ¨è¿™é‡Œã€‚</small></div>}
                </section>
              )}

              {ledgerTab === "bills" && (
                <section className="bill-panel">
                  <div className="bill-panel-head"><p>æ°´è´¹æŒ‰è´¦æœŸè¡¥ç®—ï¼Œé¢„ä»˜ç”µè´¹æŒ‰ä½™é¢å˜åŒ–åˆ†æ‘Šã€‚</p><button type="button" onClick={() => openPanel("bill")}>ï¼‹ æ·»ä¸€é¡¹</button></div>
                  <div className="bill-grid">
                    {data.bills.map((bill) => {
                      const dailyShare = billDailyShare(bill);
                      const mode = billModeOf(bill);
                      const end = billEnd(bill);
                      const days = end ? inclusiveDays(billStart(bill), end) : 0;
                      return (
                        <article key={bill.id}>
                          <span className="bill-mark">{mode === "postpaid" ? "æ°´" : "ç”µ"}</span>
                          <div><small>{mode === "postpaid" ? `å…ˆç”¨åä»˜ Â· ${days} å¤©` : dailyShare === null ? "å…ˆä»˜åç”¨ Â· å¾…æ›´æ–°ä½™é¢" : `å…ˆä»˜åç”¨ Â· å·²è®¡ç®— ${days} å¤©`}</small><h3>{bill.name}</h3><p>{mode === "postpaid" ? `${money(bill.amount)} Â· ${billStart(bill)} è‡³ ${end}` : dailyShare === null ? `${money(bill.amount)} å……å€¼` : `å·²æ¶ˆè€— ${money(billAllocatedTotal(bill) ?? 0)}`}</p></div>
                          <div className="bill-side"><strong>{dailyShare === null ? "å¾…ç»“ç®—" : money(dailyShare)}{dailyShare !== null && <small>/å¤©</small>}</strong><div><button type="button" onClick={() => editBill(bill)}>{mode === "prepaid" && dailyShare === null ? "æ›´æ–°ä½™é¢" : "ç¼–è¾‘"}</button><button type="button" onClick={() => deleteBill(bill.id)}>åˆ é™¤</button></div></div>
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

      <nav className="bottom-nav" aria-label="æ‰‹æœºç«¯ä¸»è¦åŠŸèƒ½">
        <button className={view === "today" ? "active" : ""} type="button" onClick={() => navigate("today")}><span>âŒ‚</span><b>æ—¥å¸¸</b></button>
        <button className={view === "items" ? "active" : ""} type="button" onClick={() => navigate("items")}><span>â–¡</span><b>ç½®ç‰©é—´</b></button>
        <button className="record-fab" type="button" onClick={() => openPanel("item")}><span>ï¼‹</span><b>æ·»åŠ ç‰©å“</b></button>
        <button className={view === "ledger" ? "active" : ""} type="button" onClick={() => navigate("ledger")}><span>â‰¡</span><b>ç”Ÿæ´»ç°¿</b></button>
      </nav>

      {panel && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setPanel(null)}>
          <section className="form-panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="form-header">
              <div><p>{panel === "item" ? "æ”¶è¿›ç½®ç‰©é—´" : panel === "record" ? (editingRecordId ? "è°ƒæ•´å·²æœ‰è®°å½•" : "ä¸€æ¬¡é€‰å¥½") : panel === "import" ? "ä»è®¢å•é‡Œè¯†åˆ«" : editingBillId ? "è¡¥å……è´¦å•ä¿¡æ¯" : "æŒ‰å®é™…æ–¹å¼è®¡ç®—"}</p><h2 id="panel-title">{panel === "item" ? "æ·»ä¸€ä»¶" : panel === "record" ? (editingRecordId ? "ç¼–è¾‘è®°å½•" : "å¤šé€‰è®°å½•") : panel === "import" ? "å¯¼å…¥è®¢å•æˆªå›¾" : editingBillId ? "ç¼–è¾‘å±…å®¶è´¦å•" : "æ·»ä¸€é¡¹å±…å®¶è´¦å•"}</h2></div>
              <button type="button" onClick={() => setPanel(null)} aria-label="å…³é—­">Ã—</button>
            </div>

            {panel === "item" && (
              <form onSubmit={addItem}>
                <label><span>ä¸œè¥¿å«ä»€ä¹ˆ</span><input autoFocus value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="ä¾‹å¦‚ï¼šå¨ƒå¨ƒèœ" required /></label>
                <div className="field-row">
                  <label><span>ä¹°äº†å¤šå°‘é’±</span><div className="input-with-unit"><i>Â¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={itemAmount} onChange={(event) => setItemAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>æ”¾åœ¨å“ªä¸€ç±»</span><select value={itemCategory} onChange={(event) => setItemCategory(event.target.value as ItemCategory)}><option>é£Ÿæ</option><option>æ—¥ç”¨</option><option>å…¶ä»–</option></select></label>
                </div>
                <div className="field-row">
                  <label><span>ä½¿ç”¨æ¬¡æ•°</span><select value={itemUsePlan} onChange={(event) => setItemUsePlan(event.target.value as UsePlan)}><option value="unknown">æš‚æ—¶ä¸ç¡®å®š</option><option value="known">å·²çŸ¥æ€»æ¬¡æ•°</option></select></label>
                  {itemUsePlan === "known" && <label><span>æ€»å…±å¯ä»¥ç”¨å‡ æ¬¡</span><input type="number" inputMode="numeric" min="1" step="1" value={itemTotalUses} onChange={(event) => setItemTotalUses(event.target.value)} placeholder="ä¾‹å¦‚ï¼š8" required /></label>}
                </div>
                <label><span>æ”¯ä»˜æ—¥æœŸ</span><input type="date" value={itemDate} onChange={(event) => setItemDate(event.target.value)} required /></label>
                <button className="submit-button" type="submit">æ”¶è¿›ç½®ç‰©é—´</button>
              </form>
            )}

            {panel === "record" && (
              <form onSubmit={saveRecord}>
                <label><span>è¿™æ¬¡æ˜¯ä»€ä¹ˆ</span><input value={recordTitle} onChange={(event) => setRecordTitle(event.target.value)} placeholder="ä¾‹å¦‚ï¼šä»Šå¤©æ™šé¥­" /></label>
                <label><span>ä½¿ç”¨æ—¥æœŸå’Œæ—¶é—´</span><input type="datetime-local" value={recordDateTime} onChange={(event) => setRecordDateTime(event.target.value)} required /></label>
                <fieldset>
                  <legend>å‹¾é€‰è¿™æ¬¡ç”¨åˆ°çš„ä¸œè¥¿</legend>
                  <div className="check-list">
                    {recordChoiceItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <div className={`check-row ${checked ? "checked" : ""}`} key={item.id}>
                          <button type="button" className="item-check" onClick={() => toggleSelected(item.id)} aria-pressed={checked}>
                            <span>{checked ? "âœ“" : ""}</span><b>{item.name}</b><small>å·²ç»ç”¨è¿‡ {item.useCount} æ¬¡</small>
                          </button>
                          {checked && !editingRecordId && <label className="finish-check"><input type="checkbox" checked={finishIds.includes(item.id)} onChange={() => toggleFinished(item.id)} /> è¿™æ¬¡æ­£å¥½ç”¨å®Œ</label>}
                        </div>
                      );
                    })}
                    {recordChoiceItems.length === 0 && <p className="no-items">ç½®ç‰©é—´è¿˜æ²¡æœ‰ä¸œè¥¿ï¼Œè¯·å…ˆæ·»ä¸€ä»¶ã€‚</p>}
                  </div>
                </fieldset>
                <button className="submit-button" type="submit" disabled={selectedIds.length === 0}>{editingRecordId ? "ä¿å­˜ä¿®æ”¹" : `æäº¤æœ¬æ¬¡ä½¿ç”¨${selectedIds.length > 0 ? `ï¼ˆ${selectedIds.length} é¡¹ï¼‰` : ""}`}</button>
              </form>
            )}

            {panel === "import" && (
              <form className="import-form" onSubmit={confirmImportedItems}>
                <label className="upload-zone">
                  <input type="file" accept="image/*" onChange={(event) => readOrderScreenshot(event.target.files?.[0])} />
                  <span>â–£</span>
                  <b>{importStatus === "idle" ? "é€‰æ‹©è®¢å•æˆªå›¾" : "é‡æ–°é€‰æ‹©æˆªå›¾"}</b>
                  <small>æ”¯æŒå¾®ä¿¡ã€æ·˜å®ã€æ‹¼å¤šå¤šç­‰è®¢å•æˆªå›¾</small>
                </label>

                {importPreview && <img className="import-preview" src={importPreview} alt="å¾…è¯†åˆ«çš„è®¢å•æˆªå›¾" />}

                {importStatus === "reading" && (
                  <div className="import-reading" role="status">
                    <div><span style={{ width: `${Math.max(6, Math.round(importProgress * 100))}%` }} /></div>
                    <p>{importMessage} Â· {Math.round(importProgress * 100)}%</p>
                  </div>
                )}

                {importStatus === "error" && <div className="import-message error" role="alert">{importMessage}</div>}

                {importStatus === "review" && (
                  <>
                    <div className="import-message"><b>{importMessage}</b><span>åç§°å’Œé‡‘é¢éƒ½å¯ä»¥ç›´æ¥ä¿®æ”¹ï¼Œç¡®è®¤æ— è¯¯åå†æ·»åŠ ã€‚</span></div>
                    <div className="import-items">
                      {importDrafts.map((item, index) => (
                        <article className="import-item" key={item.id}>
                          <div className="import-item-head"><b>å•†å“ {index + 1}</b><button type="button" onClick={() => setImportDrafts((current) => current.filter((value) => value.id !== item.id))}>åˆ é™¤</button></div>
                          <label><span>å•†å“åç§°</span><input value={item.name} onChange={(event) => updateImportDraft(item.id, { name: event.target.value })} required /></label>
                          <div className="import-item-fields">
                            <label><span>å®ä»˜é‡‘é¢</span><div className="input-with-unit"><i>Â¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={item.amount} onChange={(event) => updateImportDraft(item.id, { amount: event.target.value })} required /></div></label>
                            <label><span>æ•°é‡</span><input type="number" inputMode="numeric" min="1" step="1" value={item.quantity} onChange={(event) => updateImportDraft(item.id, { quantity: event.target.value })} /></label>
                            <label><span>æ€»æ¬¡æ•°ï¼ˆå¯é€‰ï¼‰</span><input type="number" inputMode="numeric" min="1" step="1" value={item.totalUses} onChange={(event) => updateImportDraft(item.id, { totalUses: event.target.value })} placeholder="ä¸ç¡®å®šå¯ç•™ç©º" /></label>
                            <label><span>åˆ†ç±»</span><select value={item.category} onChange={(event) => updateImportDraft(item.id, { category: event.target.value as ItemCategory })}><option>é£Ÿæ</option><option>æ—¥ç”¨</option><option>å…¶ä»–</option></select></label>
                          </div>
                          <label><span>è§„æ ¼</span><input value={item.spec} onChange={(event) => updateImportDraft(item.id, { spec: event.target.value })} placeholder="å¯ä¸å¡«" /></label>
                        </article>
                      ))}
                    </div>
                    <label><span>æ”¯ä»˜æ—¥æœŸ</span><input type="date" value={importDate} onChange={(event) => setImportDate(event.target.value)} required /></label>
                    <button className="submit-button" type="submit" disabled={importDrafts.length === 0}>ç¡®è®¤æ·»åŠ  {importDrafts.length} ä»¶å•†å“</button>
                  </>
                )}
              </form>
            )}

            {panel === "bill" && (
              <form onSubmit={saveBill}>
                <label><span>è®¡ç®—æ–¹å¼</span><select value={billMode} onChange={(event) => setBillMode(event.target.value as BillMode)}><option value="postpaid">å…ˆç”¨åä»˜ Â· æ°´è´¹ã€ç‡ƒæ°”è´¹</option><option value="prepaid">å…ˆä»˜åç”¨ Â· é¢„ä»˜ç”µè´¹</option></select></label>
                <div className="form-tip"><b>{billMode === "postpaid" ? "è´¦å•å‡ºæ¥åè¡¥ç®—" : "å……å€¼å…ˆè®°æ”¯ä»˜ï¼Œä½™é¢æ›´æ–°åå†åˆ†æ‘Š"}</b><span>{billMode === "postpaid" ? "å¡«å†™è´¦å•è¦†ç›–çš„å¼€å§‹å’Œç»“æŸæ—¥æœŸï¼Œè´¹ç”¨ä¼šè¡¥åˆ°è¿™æ®µæ—¶é—´ã€‚" : "æš‚æ—¶ä¸çŸ¥é“èƒ½ç”¨å¤šä¹…ä¹Ÿæ²¡å…³ç³»ï¼Œå½“å‰ä½™é¢å¯ä»¥ä»¥åå†è¡¥å……ã€‚"}</span></div>
                <label><span>åç§°</span><input autoFocus value={billName} onChange={(event) => setBillName(event.target.value)} placeholder={billMode === "postpaid" ? "ä¾‹å¦‚ï¼š12æœˆæ°´è´¹" : "ä¾‹å¦‚ï¼š12æœˆç”µè´¹å……å€¼"} required /></label>
                <div className="field-row">
                  <label><span>{billMode === "postpaid" ? "è´¦å•é‡‘é¢" : "å……å€¼é‡‘é¢"}</span><div className="input-with-unit"><i>Â¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>{billMode === "postpaid" ? "æ”¯ä»˜æ—¥æœŸ" : "å……å€¼æ—¥æœŸ"}</span><input type="date" value={billDate} onChange={(event) => setBillDate(event.target.value)} required /></label>
                </div>

                {billMode === "postpaid" ? (
                  <>
                    <div className="field-row">
                      <label><span>è´¦æœŸå¼€å§‹</span><input type="date" value={billStartDate} onChange={(event) => setBillStartDate(event.target.value)} required /></label>
                      <label><span>è´¦æœŸç»“æŸ</span><input type="date" min={billStartDate} value={billEndDate} onChange={(event) => setBillEndDate(event.target.value)} required /></label>
                    </div>
                    <div className="bill-preview"><span>{inclusiveDays(billStartDate, billEndDate)} å¤©å¹³å‡æ¯å¤©</span><strong>{Number(billAmount) > 0 ? money(Number(billAmount) / inclusiveDays(billStartDate, billEndDate)) : "Â¥0.00"}</strong></div>
                  </>
                ) : (
                  <>
                    <div className="field-row">
                      <label><span>å……å€¼å‰ä½™é¢</span><div className="input-with-unit"><i>Â¥</i><input type="number" inputMode="decimal" min="0" step="0.01" value={billOpeningBalance} onChange={(event) => setBillOpeningBalance(event.target.value)} placeholder="0.00" /></div></label>
                      <label><span>å½“å‰å‰©ä½™ä½™é¢ï¼ˆå¯ç¨åå¡«ï¼‰</span><div className="input-with-unit"><i>Â¥</i><input type="number" inputMode="decimal" min="0" step="0.01" value={billRemainingBalance} onChange={(event) => setBillRemainingBalance(event.target.value)} placeholder="æš‚æ—¶ä¸çŸ¥é“å¯ç•™ç©º" /></div></label>
                    </div>
                    {billRemainingBalance.trim() !== "" && <label><span>ä½™é¢è®°å½•æ—¥æœŸ</span><input type="date" min={billDate} value={billBalanceDate} onChange={(event) => setBillBalanceDate(event.target.value)} required /></label>}
                    <div className="bill-preview"><span>{billRemainingBalance.trim() === "" ? "å½“å‰çŠ¶æ€" : `å·²æ¶ˆè€— ${money(Math.max(0, (Number(billOpeningBalance) || 0) + (Number(billAmount) || 0) - Number(billRemainingBalance)))}`}</span><strong>{billRemainingBalance.trim() === "" ? "å¾…ç»“ç®—" : money(Math.max(0, (Number(billOpeningBalance) || 0) + (Number(billAmount) || 0) - Number(billRemainingBalance)) / inclusiveDays(billDate, billBalanceDate))}{billRemainingBalance.trim() !== "" && <small>/å¤©</small>}</strong></div>
                  </>
                )}
                <button className="submit-button" type="submit">{editingBillId ? "ä¿å­˜ä¿®æ”¹" : "ä¿å­˜è¿™é¡¹è´¦å•"}</button>
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
