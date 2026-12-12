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
    const totals: Record<string, { allo×MöâÚ$z{-®éÜj×—Ğ ¢¶ÆVFvW%F"ÓÓÒ&&–ÆÇ2"bb€¢Ç6V7F–öâ6Æ74æÖSÒ&&–ÆÂ×æVÂ#à¢ÆF—b6Æ74æÖSÒ&&–ÆÂ×æVÂÖ†VB#ãÇîkN‹KhÈ‹JniÉşŠ^zé~ûÈÎš(NK¹yK^‹KhÈKÙš)ŞXùXÉnXˆni®8#Â÷ãÆ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ÷VåæVÂ‚&&–ÆÂ"—ÓîûÈ²k{¾Kˆš“Âö'WGFöããÂöF—cà¢ÆF—b6Æ74æÖSÒ&&–ÆÂÖw&–B#à¢¶FFæ&–ÆÇ2æÖ‚†&–ÆÂ’Óâ°¢6öç7BF–Ç•6†&RÒ&–ÆÄF–Ç•6†&R†&–ÆÂ“°¢6öç7BÖöFRÒ&–ÆÄÖöFTöb†&–ÆÂ“°¢6öç7BVæBÒ&–ÆÄVæB†&–ÆÂ“°¢6öç7BF—2ÒVæBò–æ6ÇW6—fTF—2†&–ÆÅ7F'B†&–ÆÂ’ÂVæB’¢°¢&WGW&â€¢Æ'F–6ÆR¶W“×¶&–ÆÂæ–GÓà¢Ç7â6Æ74æÖSÒ&&–ÆÂÖÖ&²#ç¶ÖöFRÓÓÒ'÷7G–B"ò.kB"¢.yKR'ÓÂ÷7ãà¢ÆF—cãÇ6ÖÆÃç¶ÖöFRÓÓÒ'÷7G–B"òXXyJYîK¹‚+rG¶F—7ÒZJ–¢F–Ç•6†&RÓÓÒçVÆÂò.XXK¹YîyJ‚+r[è^i»NikKÙš)Ò"¢XXK¹YîyJ‚+r[{.ŠêzérG¶F—7ÒZJ–ÓÂ÷6ÖÆÃãÆƒ3ç¶&–ÆÂææÖWÓÂöƒ3ãÇç¶ÖöFRÓÓÒ'÷7G–B"òG¶ÖöæW’†&–ÆÂæÖ÷VçB—Ò+rG¶&–ÆÅ7F'B†&–ÆÂ—Òˆ{2G¶VæGÖ¢F–Ç•6†&RÓÓÒçVÆÂòG¶ÖöæW’†&–ÆÂæÖ÷VçB—ÒXX^XÆ¢[{.khˆ	rG¶ÖöæW’†&–ÆÄÆÆö6FVEF÷FÂ†&–ÆÂ’óò—ÖÓÂ÷ãÂöF—cà¢ÆF—b6Æ74æÖSÒ&&–ÆÂ×6–FR#ãÇ7G&öæsç¶F–Ç•6†&RÓÓÒçVÆÂò.[è^{¹>zér"¢ÖöæW’†F–Ç•6†&R—×¶F–Ç•6†&RÓÒçVÆÂbbÇ6ÖÆÃâşZJ“Â÷6ÖÆÃçÓÂ÷7G&öæsãÆF—cãÆ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâVF—D&–ÆÂ†&–ÆÂ—Óç¶ÖöFRÓÓÒ'&W–B"bbF–Ç•6†&RÓÓÒçVÆÂò.i»NikKÙš)Ò"¢.{Én‹é'ÓÂö'WGFöããÆ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’ÓâFVÆWFT&–ÆÂ†&–ÆÂæ–B—ÓîXŠ™šCÂö'WGFöããÂöF—cãÂöF—cà¢Âö'F–6ÆSà¢“°¢Ò—Ğ¢ÂöF—cà¢Â÷6V7F–öãà¢—Ğ¢ÂöF—cà¢—Ğ¢ÂöF—cà¢Â÷6V7F–öãà ¢Ææb6Æ74æÖSÒ&&÷GFöÒÖæb"&–ÖÆ&VÃÒ.h˜¾iË®zºşK‹¾ŠhX©şˆ;Ò#à¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ'FöF’"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚'FöF’"—ÓãÇ7ãî(È#Â÷7ããÆ#îiz^[‹ƒÂö#ãÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ&—FV×2"ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚&—FV×2"—ÓãÇ7ãî)jÂ÷7ããÆ#î{Úîxš™{CÂö#ãÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖSÒ'&V6÷&BÖf""G—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ÷VåæVÂ‚&—FVÒ"—ÓãÇ7ãîûÈ³Â÷7ããÆ#îk{¾XªxšY8Âö#ãÂö'WGFöãà¢Æ'WGFöâ6Æ74æÖS×·f–WrÓÓÒ&ÆVFvW""ò&7F—fR"¢"'ÒG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâæf–vFR‚&ÆVFvW""—ÓãÇ7ãî(šÂ÷7ããÆ#îyIşkK¾{óÂö#ãÂö'WGFöãà¢Âöæcà ¢·æVÂbb€¢ÆF—b6Æ74æÖSÒ&ÖöFÂÖ&6¶G&÷"&öÆSÒ'&W6VçFF–öâ"öäÖ÷W6TF÷vã×²‚’Óâ6WEæVÂ†çVÆÂ—Óà¢Ç6V7F–öâ6Æ74æÖSÒ&f÷&Ò×æVÂ"&öÆSÒ&F–Æör"&–ÖÖöFÃÒ'G'VR"&–ÖÆ&VÆÆVF'“Ò'æVÂ×F—FÆR"öäÖ÷W6TF÷vã×²†WfVçB’ÓâWfVçBç7F÷&÷vF–öâ‚—Óà¢ÆF—b6Æ74æÖSÒ&f÷&ÒÖ†VFW"#à¢ÆF—cãÇç·æVÂÓÓÒ&—FVÒ"ò.iKn‹ù¾{Úîxš™{B"¢æVÂÓÓÒ'&V6÷&B"ò†VF—F–æu&V6÷&D–Bò.‹>i[N[{.iÈŠë[ÙR"¢.KˆjÊ˜Z[Ò"’¢æVÂÓÓÒ&–×÷'B"ò.K¸îŠê.XÙ^˜xÎŠønXŠ²"¢VF—F–æt&–ÆÄ–Bò.Š^XX^‹JnXÙ^Kúhò"¢.hÈZéî™˜^ik[ÈşŠêzér'ÓÂ÷ãÆƒ"–CÒ'æVÂ×F—FÆR#ç·æVÂÓÓÒ&—FVÒ"ò.k{¾KˆK»b"¢æVÂÓÓÒ'&V6÷&B"ò†VF—F–æu&V6÷&D–Bò.{Én‹éŠë[ÙR"¢.ZI®˜Šë[ÙR"’¢æVÂÓÓÒ&–×÷'B"ò.ZûÎXZ^Šê.XÙ^hŠ®Y»â"¢VF—F–æt&–ÆÄ–Bò.{Én‹é[^Zën‹JnXÙR"¢.k{¾Kˆš[^Zën‹JnXÙR'ÓÂöƒ#ãÂöF—cà¢Æ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WEæVÂ†çVÆÂ—Ò&–ÖÆ&VÃÒ.X[>™zÒ#ì9sÂö'WGFöãà¢ÂöF—cà ¢·æVÂÓÓÒ&—FVÒ"bb€¢Æf÷&Òöå7V&Ö—C×¶FD—FV×Óà¢ÆÆ&VÃãÇ7ãîK‰ÎŠ[şXú¾K¸K˜ƒÂ÷7ããÆ–çWBWFôfö7W2fÇVS×¶—FVÔæÖWÒöä6†ævS×²†WfVçB’Óâ6WD—FVÔæÖR†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò.Kè¾Zh.ûÉ®Zˆ>Zˆ>ˆùÂ"&WV—&VBóãÂöÆ&VÃà¢ÆF—b6Æ74æÖSÒ&f–VÆB×&÷r#à¢ÆÆ&VÃãÇ7ãîK›K¨nZI®[	™+Â÷7ããÆF—b6Æ74æÖSÒ&–çWB×v—F‚×Væ—B#ãÆ“ì*SÂö“ãÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&FV6–ÖÂ"Ö–ãÒ#ã"7FWÒ#ã"fÇVS×¶—FVÔÖ÷VçGÒöä6†ævS×²†WfVçB’Óâ6WD—FVÔÖ÷VçB†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò#ã"&WV—&VBóãÂöF—cãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãîiKîYÊY:®Kˆ{³Â÷7ããÇ6VÆV7BfÇVS×¶—FVÔ6FVv÷'—Òöä6†ævS×²†WfVçB’Óâ6WD—FVÔ6FVv÷'’†WfVçBçF&vWBçfÇVR2—FVÔ6FVv÷'’—ÓãÆ÷F–öãîš9şiÙÂö÷F–öããÆ÷F–öãîiz^yJƒÂö÷F–öããÆ÷F–öãîX[nK¹cÂö÷F–öããÂ÷6VÆV7CãÂöÆ&VÃà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ&f–VÆB×&÷r#à¢ÆÆ&VÃãÇ7ãîKÛşyJjÊi[Â÷7ããÇ6VÆV7BfÇVS×¶—FVÕW6UÆçÒöä6†ævS×²†WfVçB’Óâ6WD—FVÕW6UÆâ†WfVçBçF&vWBçfÇVR2W6UÆâ—ÓãÆ÷F–öâfÇVSÒ'Væ¶æ÷vâ#îi¨.i{nKˆŞzîZé£Âö÷F–öããÆ÷F–öâfÇVSÒ&¶æ÷vâ#î[{.yú^h¾jÊi[Âö÷F–öããÂ÷6VÆV7CãÂöÆ&VÃà¢¶—FVÕW6UÆâÓÓÒ&¶æ÷vâ"bbÆÆ&VÃãÇ7ãîh¾X[XúşKº^yJXzjÊÂ÷7ããÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&çVÖW&–2"Ö–ãÒ#"7FWÒ#"fÇVS×¶—FVÕF÷FÅW6W7Òöä6†ævS×²†WfVçB’Óâ6WD—FVÕF÷FÅW6W2†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò.Kè¾Zh.ûÉ£‚"&WV—&VBóãÂöÆ&VÃçĞ¢ÂöF—cà¢ÆÆ&VÃãÇ7ãîiJşK¹iz^iÉóÂ÷7ããÆ–çWBG—SÒ&FFR"fÇVS×¶—FVÔFFWÒöä6†ævS×²†WfVçB’Óâ6WD—FVÔFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢Æ'WGFöâ6Æ74æÖSÒ'7V&Ö—BÖ'WGFöâ"G—SÒ'7V&Ö—B#îiKn‹ù¾{Úîxš™{CÂö'WGFöãà¢Âöf÷&Óà¢—Ğ ¢·æVÂÓÓÒ'&V6÷&B"bb€¢Æf÷&Òöå7V&Ö—C×·6fU&V6÷&GÓà¢ÆÆ&VÃãÇ7ãî‹ùjÊiŠşK¸K˜ƒÂ÷7ããÆ–çWBfÇVS×·&V6÷&EF—FÆWÒöä6†ævS×²†WfVçB’Óâ6WE&V6÷&EF—FÆR†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò.Kè¾Zh.ûÉ®K¸®ZJi™®šZÒ"óãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãîKÛşyJiz^iÉşY(Îi{n™{CÂ÷7ããÆ–çWBG—SÒ&FFWF–ÖRÖÆö6Â"fÇVS×·&V6÷&DFFUF–ÖWÒöä6†ævS×²†WfVçB’Óâ6WE&V6÷&DFFUF–ÖR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢Æf–VÆG6WCà¢ÆÆVvVæCîX»î˜‹ùjÊyJX‹y¨NK‰ÎŠ[óÂöÆVvVæCà¢ÆF—b6Æ74æÖSÒ&6†V6²ÖÆ—7B#à¢·&V6÷&D6†ö–6T—FV×2æÖ‚†—FVÒ’Óâ°¢6öç7B6†V6¶VBÒ6VÆV7FVD–G2æ–æ6ÇVFW2†—FVÒæ–B“°¢&WGW&â€¢ÆF—b6Æ74æÖS×¶6†V6²×&÷rG¶6†V6¶VBò&6†V6¶VB"¢"'ÖÒ¶W“×¶—FVÒæ–GÓà¢Æ'WGFöâG—SÒ&'WGFöâ"6Æ74æÖSÒ&—FVÒÖ6†V6²"öä6Æ–6³×²‚’ÓâFövvÆU6VÆV7FVB†—FVÒæ–B—Ò&–×&W76VC×¶6†V6¶VGÓà¢Ç7ãç¶6†V6¶VBò.)É2"¢"'ÓÂ÷7ããÆ#ç¶—FVÒææÖWÓÂö#ãÇ6ÖÆÃî[{.{¸şyJ‹ør¶—FVÒçW6T6÷VçGÒjÊÂ÷6ÖÆÃà¢Âö'WGFöãà¢¶6†V6¶VBbbVF—F–æu&V6÷&D–BbbÆÆ&VÂ6Æ74æÖSÒ&f–æ—6‚Ö6†V6²#ãÆ–çWBG—SÒ&6†V6¶&÷‚"6†V6¶VC×¶f–æ—6„–G2æ–æ6ÇVFW2†—FVÒæ–B—Òöä6†ævS×²‚’ÓâFövvÆTf–æ—6†VB†—FVÒæ–B—Òóâ‹ùjÊjÚ>Z[ŞyJZèÃÂöÆ&VÃçĞ¢ÂöF—cà¢“°¢Ò—Ğ¢·&V6÷&D6†ö–6T—FV×2æÆVæwF‚ÓÓÒbbÇ6Æ74æÖSÒ&æòÖ—FV×2#î{Úîxš™{N‹ùk*iÈK‰ÎŠ[şûÈÎŠû~XXk{¾KˆK»n8#Â÷çĞ¢ÂöF—cà¢Âöf–VÆG6WCà¢Æ'WGFöâ6Æ74æÖSÒ'7V&Ö—BÖ'WGFöâ"G—SÒ'7V&Ö—B"F—6&ÆVC×·6VÆV7FVD–G2æÆVæwF‚ÓÓÒÓç¶VF—F–æu&V6÷&D–Bò.KùŞZÙKúîiK’"¢hùKªNiÊÎjÊKÛşyJ‚G·6VÆV7FVD–G2æÆVæwF‚âòûÈ‚G·6VÆV7FVD–G2æÆVæwF‡ÒšûÈ–¢"'ÖÓÂö'WGFöãà¢Âöf÷&Óà¢—Ğ ¢·æVÂÓÓÒ&–×÷'B"bb€¢Æf÷&Ò6Æ74æÖSÒ&–×÷'BÖf÷&Ò"öå7V&Ö—C×¶6öæf—&Ô–×÷'FVD—FV×7Óà¢ÆÆ&VÂ6Æ74æÖSÒ'WÆöB×¦öæR#à¢Æ–çWBG—SÒ&f–ÆR"66WCÒ&–ÖvRò¢"öä6†ævS×²†WfVçB’Óâ&VD÷&FW%67&VVç6†÷B†WfVçBçF&vWBæf–ÆW3òå³Ò—Òóà¢Ç7ãî)j3Â÷7ãà¢Æ#ç¶–×÷'E7FGW2ÓÓÒ&–FÆR"ò.˜hºŠê.XÙ^hŠ®Y»â"¢.˜xŞik˜hºhŠ®Y»â'ÓÂö#à¢Ç6ÖÆÃîiJşhÈ[êîKú8kyZéŞ8h»ÎZI®ZI®zØŠê.XÙ^hŠ®Y»ãÂ÷6ÖÆÃà¢ÂöÆ&VÃà ¢¶–×÷'E&Wf–WrbbÆ–Ör6Æ74æÖSÒ&–×÷'B×&Wf–Wr"7&3×¶–×÷'E&Wf–WwÒÇCÒ.[è^ŠønXŠ¾y¨NŠê.XÙ^hŠ®Y»â"óçĞ ¢¶–×÷'E7FGW2ÓÓÒ'&VF–ær"bb€¢ÆF—b6Æ74æÖSÒ&–×÷'B×&VF–ær"&öÆSÒ'7FGW2#à¢ÆF—cãÇ7â7G–ÆS×·²v–GFƒ¢G´ÖF‚æÖ‚ƒbÂÖF‚ç&÷VæB†–×÷'E&öw&W72¢’—ÒV×ÒóãÂöF—cà¢Çç¶–×÷'DÖW76vWÒ+r´ÖF‚ç&÷VæB†–×÷'E&öw&W72¢—ÒSÂ÷à¢ÂöF—cà¢—Ğ ¢¶–×÷'E7FGW2ÓÓÒ&W'&÷""bbÆF—b6Æ74æÖSÒ&–×÷'BÖÖW76vRW'&÷""&öÆSÒ&ÆW'B#ç¶–×÷'DÖW76vWÓÂöF—cçĞ ¢¶–×÷'E7FGW2ÓÓÒ'&Wf–Wr"bb€¢Ãà¢ÆF—b6Æ74æÖSÒ&–×÷'BÖÖW76vR#ãÆ#ç¶–×÷'DÖW76vWÓÂö#ãÇ7ãîYŞz{Y(Î˜yš)Ş˜;ŞXúşKº^y»Nhê^KúîiKûÈÎzîŠêNizŠúşYîXhŞk{¾Xª8#Â÷7ããÂöF—cà¢ÆF—b6Æ74æÖSÒ&–×÷'BÖ—FV×2#à¢¶–×÷'DG&gG2æÖ‚†—FVÒÂ–æFW‚’Óâ€¢Æ'F–6ÆR6Æ74æÖSÒ&–×÷'BÖ—FVÒ"¶W“×¶—FVÒæ–GÓà¢ÆF—b6Æ74æÖSÒ&–×÷'BÖ—FVÒÖ†VB#ãÆ#îYXnY8¶–æFW‚²ÓÂö#ãÆ'WGFöâG—SÒ&'WGFöâ"öä6Æ–6³×²‚’Óâ6WD–×÷'DG&gG2‚†7W'&VçB’Óâ7W'&VçBæf–ÇFW"‚‡fÇVR’ÓâfÇVRæ–BÓÒ—FVÒæ–B’—ÓîXŠ™šCÂö'WGFöããÂöF—cà¢ÆÆ&VÃãÇ7ãîYXnY8YŞz{Â÷7ããÆ–çWBfÇVS×¶—FVÒææÖWÒöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²æÖS¢WfVçBçF&vWBçfÇVRÒ—Ò&WV—&VBóãÂöÆ&VÃà¢ÆF—b6Æ74æÖSÒ&–×÷'BÖ—FVÒÖf–VÆG2#à¢ÆÆ&VÃãÇ7ãîZéîK¹˜yš)ÓÂ÷7ããÆF—b6Æ74æÖSÒ&–çWB×v—F‚×Væ—B#ãÆ“ì*SÂö“ãÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&FV6–ÖÂ"Ö–ãÒ#ã"7FWÒ#ã"fÇVS×¶—FVÒæÖ÷VçGÒöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²Ö÷VçC¢WfVçBçF&vWBçfÇVRÒ—Ò&WV—&VBóãÂöF—cãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãîi[˜xóÂ÷7ããÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&çVÖW&–2"Ö–ãÒ#"7FWÒ#"fÇVS×¶—FVÒçVçF—G—Òöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²VçF—G“¢WfVçBçF&vWBçfÇVRÒ—ÒóãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãîh¾jÊi[ûÈXúş˜ûÈ“Â÷7ããÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&çVÖW&–2"Ö–ãÒ#"7FWÒ#"fÇVS×¶—FVÒçF÷FÅW6W7Òöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²F÷FÅW6W3¢WfVçBçF&vWBçfÇVRÒ—ÒÆ6V†öÆFW#Ò.KˆŞzîZé®XúşyYz›¢"óãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãîXˆn{³Â÷7ããÇ6VÆV7BfÇVS×¶—FVÒæ6FVv÷'—Òöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²6FVv÷'“¢WfVçBçF&vWBçfÇVR2—FVÔ6FVv÷'’Ò—ÓãÆ÷F–öãîš9şiÙÂö÷F–öããÆ÷F–öãîiz^yJƒÂö÷F–öããÆ÷F–öãîX[nK¹cÂö÷F–öããÂ÷6VÆV7CãÂöÆ&VÃà¢ÂöF—cà¢ÆÆ&VÃãÇ7ãîŠxNjÃÂ÷7ããÆ–çWBfÇVS×¶—FVÒç7V7Òöä6†ævS×²†WfVçB’ÓâWFFT–×÷'DG&gB†—FVÒæ–BÂ²7V3¢WfVçBçF&vWBçfÇVRÒ—ÒÆ6V†öÆFW#Ò.XúşKˆŞZ²"óãÂöÆ&VÃà¢Âö'F–6ÆSà¢’—Ğ¢ÂöF—cà¢ÆÆ&VÃãÇ7ãîiJşK¹iz^iÉóÂ÷7ããÆ–çWBG—SÒ&FFR"fÇVS×¶–×÷'DFFWÒöä6†ævS×²†WfVçB’Óâ6WD–×÷'DFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢Æ'WGFöâ6Æ74æÖSÒ'7V&Ö—BÖ'WGFöâ"G—SÒ'7V&Ö—B"F—6&ÆVC×¶–×÷'DG&gG2æÆVæwF‚ÓÓÒÓîzîŠêNk{¾Xª¶–×÷'DG&gG2æÆVæwF‡ÒK»nYXnY8Âö'WGFöãà¢Âóà¢—Ğ¢Âöf÷&Óà¢—Ğ ¢·æVÂÓÓÒ&&–ÆÂ"bb€¢Æf÷&Òöå7V&Ö—C×·6fT&–ÆÇÓà¢ÆÆ&VÃãÇ7ãîŠêzé~ik[ÈóÂ÷7ããÇ6VÆV7BfÇVS×¶&–ÆÄÖöFWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄÖöFR†WfVçBçF&vWBçfÇVR2&–ÆÄÖöFR—ÓãÆ÷F–öâfÇVSÒ'÷7G–B#îXXyJYîK¹‚+rkN‹K8xx>k	N‹K“Âö÷F–öããÆ÷F–öâfÇVSÒ'&W–B#îXXK¹YîyJ‚+rš(NK¹yK^‹K“Âö÷F–öããÂ÷6VÆV7CãÂöÆ&VÃà¢ÆF—b6Æ74æÖSÒ&f÷&Ò×F—#ãÆ#ç¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò.‹JnXÙ^X{®iÚ^YîŠ^zér"¢.XX^XÎXXŠëiJşK¹ûÈÎKÙš)Şi»NikYîXhŞXˆni¢'ÓÂö#ãÇ7ãç¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò.Z¾Xi‹JnXÙ^Šhny¹ny¨N[ÈZx¾Y(Î{¹>iÙşiz^iÉşûÈÎ‹KyJKÉ®Š^X‹‹ùjë^i{n™{N8""¢.i¨.i{nKˆŞyú^˜>ˆ;ŞyJZI®K˜^K™şk*X[>{;¾ûÈÎ[Ù>X˜ŞKÙš)ŞXúşKº^Kº^YîXhŞŠ^XX^8"'ÓÂ÷7ããÂöF—cà¢ÆÆ&VÃãÇ7ãîYŞz{Â÷7ããÆ–çWBWFôfö7W2fÇVS×¶&–ÆÄæÖWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄæÖR†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#×¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò.Kè¾Zh.ûÉ£.iÈkN‹K’"¢.Kè¾Zh.ûÉ£.iÈyK^‹KXX^XÂ'Ò&WV—&VBóãÂöÆ&VÃà¢ÆF—b6Æ74æÖSÒ&f–VÆB×&÷r#à¢ÆÆ&VÃãÇ7ãç¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò.‹JnXÙ^˜yš)Ò"¢.XX^XÎ˜yš)Ò'ÓÂ÷7ããÆF—b6Æ74æÖSÒ&–çWB×v—F‚×Væ—B#ãÆ“ì*SÂö“ãÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&FV6–ÖÂ"Ö–ãÒ#ã"7FWÒ#ã"fÇVS×¶&–ÆÄÖ÷VçGÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄÖ÷VçB†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò#ã"&WV—&VBóãÂöF—cãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãç¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò.iJşK¹iz^iÉò"¢.XX^XÎiz^iÉò'ÓÂ÷7ããÆ–çWBG—SÒ&FFR"fÇVS×¶&–ÆÄFFWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢ÂöF—cà ¢¶&–ÆÄÖöFRÓÓÒ'÷7G–B"ò€¢Ãà¢ÆF—b6Æ74æÖSÒ&f–VÆB×&÷r#à¢ÆÆ&VÃãÇ7ãî‹JniÉş[ÈZx³Â÷7ããÆ–çWBG—SÒ&FFR"fÇVS×¶&–ÆÅ7F'DFFWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÅ7F'DFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãî‹JniÉş{¹>iÙóÂ÷7ããÆ–çWBG—SÒ&FFR"Ö–ã×¶&–ÆÅ7F'DFFWÒfÇVS×¶&–ÆÄVæDFFWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄVæDFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃà¢ÂöF—cà¢ÆF—b6Æ74æÖSÒ&&–ÆÂ×&Wf–Wr#ãÇ7ãç¶–æ6ÇW6—fTF—2†&–ÆÅ7F'DFFRÂ&–ÆÄVæDFFR—ÒZJ[›>YØ~jøşZJ“Â÷7ããÇ7G&öæsç´çVÖ&W"†&–ÆÄÖ÷VçB’âòÖöæW’„çVÖ&W"†&–ÆÄÖ÷VçB’ò–æ6ÇW6—fTF—2†&–ÆÅ7F'DFFRÂ&–ÆÄVæDFFR’’¢,*Sã'ÓÂ÷7G&öæsãÂöF—cà¢Âóà¢’¢€¢Ãà¢ÆF—b6Æ74æÖSÒ&f–VÆB×&÷r#à¢ÆÆ&VÃãÇ7ãîXX^XÎX˜ŞKÙš)ÓÂ÷7ããÆF—b6Æ74æÖSÒ&–çWB×v—F‚×Væ—B#ãÆ“ì*SÂö“ãÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&FV6–ÖÂ"Ö–ãÒ#"7FWÒ#ã"fÇVS×¶&–ÆÄ÷Væ–æt&Ææ6WÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄ÷Væ–æt&Ææ6R†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò#ã"óãÂöF—cãÂöÆ&VÃà¢ÆÆ&VÃãÇ7ãî[Ù>X˜ŞXšKÙKÙš)ŞûÈXúşzˆŞYîZ¾ûÈ“Â÷7ããÆF—b6Æ74æÖSÒ&–çWB×v—F‚×Væ—B#ãÆ“ì*SÂö“ãÆ–çWBG—SÒ&çVÖ&W""–çWDÖöFSÒ&FV6–ÖÂ"Ö–ãÒ#"7FWÒ#ã"fÇVS×¶&–ÆÅ&VÖ–æ–æt&Ææ6WÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÅ&VÖ–æ–æt&Ææ6R†WfVçBçF&vWBçfÇVR—ÒÆ6V†öÆFW#Ò.i¨.i{nKˆŞyú^˜>XúşyYz›¢"óãÂöF—cãÂöÆ&VÃà¢ÂöF—cà¢¶&–ÆÅ&VÖ–æ–æt&Ææ6RçG&–Ò‚’ÓÒ""bbÆÆ&VÃãÇ7ãîKÙš)ŞŠë[Ù^iz^iÉóÂ÷7ããÆ–çWBG—SÒ&FFR"Ö–ã×¶&–ÆÄFFWÒfÇVS×¶&–ÆÄ&Ææ6TFFWÒöä6†ævS×²†WfVçB’Óâ6WD&–ÆÄ&Ææ6TFFR†WfVçBçF&vWBçfÇVR—Ò&WV—&VBóãÂöÆ&VÃçĞ¢ÆF—b6Æ74æÖSÒ&&–ÆÂ×&Wf–Wr#ãÇ7ãç¶&–ÆÅ&VÖ–æ–æt&Ææ6RçG&–Ò‚’ÓÓÒ""ò.[Ù>X˜Şx«nh"¢[{.khˆ	rG¶ÖöæW’„ÖF‚æÖ‚ƒÂ„çVÖ&W"†&–ÆÄ÷Væ–æt&Ææ6R’ÇÂ’²„çVÖ&W"†&–ÆÄÖ÷VçB’ÇÂ’ÒçVÖ&W"†&–ÆÅ&VÖ–æ–æt&Ææ6R’’—ÖÓÂ÷7ããÇ7G&öæsç¶&–ÆÅ&VÖ–æ–æt&Ææ6RçG&–Ò‚’ÓÓÒ""ò.[è^{¹>zér"¢ÖöæW’„ÖF‚æÖ‚ƒÂ„çVÖ&W"†&–ÆÄ÷Væ–æt&Ææ6R’ÇÂ’²„çVÖ&W"†&–ÆÄÖ÷VçB’ÇÂ’ÒçVÖ&W"†&–ÆÅ&VÖ–æ–æt&Ææ6R’’ò–æ6ÇW6—fTF—2†&–ÆÄFFRÂ&–ÆÄ&Ææ6TFFR’—×¶&–ÆÅ&VÖ–æ–æt&Ææ6RçG&–Ò‚’ÓÒ""bbÇ6ÖÆÃâşZJ“Â÷6ÖÆÃçÓÂ÷7G&öæsãÂöF—cà¢Âóà¢—Ğ¢Æ'WGFöâ6Æ74æÖSÒ'7V&Ö—BÖ'WGFöâ"G—SÒ'7V&Ö—B#ç¶VF—F–æt&–ÆÄ–Bò.KùŞZÙKúîiK’"¢.KùŞZÙ‹ùš‹JnXÙR'ÓÂö'WGFöãà¢Âöf÷&Óà¢—Ğ¢Â÷6V7F–öãà¢ÂöF—cà¢—Ğ¢ÂöÖ–ãà¢“°§Ğ