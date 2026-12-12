"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type ItemCategory = "é£Ÿæ" | "æ—¥ç”¨" | "å…¶ä»–";
type ItemStatus = "active" | "finished";
type View = "today" | "items" | "ledger";
type LedgerTab = "records" | "settled" | "bills";
type Panel = "item" | "record" | "bill" | null;
type RecentRange = "today" | "week" | "month" | "previous" | "custom";

type StockItem = {
  id: string;
  name: string;
  amount: number;
  category: ItemCategory;
  spec?: string;
  source?: string;
  useCount: number;
  status: ItemStatus;
  createdAt: string;
  finishedAt?: string;
};

type UseRecord = { id: string; title: string; itemIds: string[]; date: string };
type UtilityBill = { id: string; name: string; amount: number; days: number; date: string };
type SavedData = { items: StockItem[]; records: UseRecord[]; bills: UtilityBill[] };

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
  const [recordTitle, setRecordTitle] = useState("ä»Šå¤©è¿™é¡¿");
  const [recordDateTime, setRecordDateTime] = useState(() => localDateTimeInputValue());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [finishIds, setFinishIds] = useState<string[]>([]);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [recentRange, setRecentRange] = useState<RecentRange>("today");
  const [recentMonth, setRecentMonth] = useState(() => monthKey(new Date()));
  const [billName, setBillName] = useState("");
  const [billAmount, setBillAmount] = useState("");
  const [billDays, setBillDays] = useState("30");
  const [billDate, setBillDate] = useState(today());
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const date = new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(today());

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
      ? data.items.filter((item) => item.status === "active" || selectedIds.includes(item.id))
      : activeItems,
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
  const dailyBills = data.bills.reduce((sum, bill) => sum + bill.amount / bill.days, 0);

  const calendarTotals = useMemo(() => {
    const totals: Record<string, { allocated: number; paid: number; pending: number }> = {};
    const ensure = (key: string) => totals[key] ?? (totals[key] = { allocated: 0, paid: 0, pending: 0 });

    data.items.forEach((item) => { ensure(dateKey(item.createdAt)).paid += item.amount; });

    data.records.forEach((record) => {
      const day = ensure(dateKey(record.date));
      record.itemIds.forEach((id) => {
        const item = data.items.find((value) => value.id === id);
        if (!item) return;
        if (item.status === "finished") day.allocated += item.amount / Math.max(1, item.useCount);
        else day.pending += 1;
      });
    });

    data.bills.forEach((bill) => {
      const start = dateKey(bill.date);
      ensure(start).paid += bill.amount;
      for (let index = 0; index < bill.days; index += 1) {
        ensure(shiftDate(start, index)).allocated += bill.amount / bill.days;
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
      setRecordTitle("ä»Šå¤©è¿™é¡¿");
      setRecordDateTime(localDateTimeInputValue());
    }
    setPanel(nextPanel);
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
    if (!itemName.trim() || amount <= 0) return;
    const next: StockItem = {
      id: `item-${Date.now()}`,
      name: itemName.trim(),
      amount,
      category: itemCategory,
      useCount: 0,
      status: "active",
      createdAt: itemDate,
    };
    setData((current) => ({ ...current, items: [next, ...current.items] }));
    setItemName("");
    setItemAmount("");
    setItemCategory("é£Ÿæ");
    setItemDate(today());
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
            return { ...item, useCount: Math.max(0, item.useCount + (isUsed ? 1 : -1)) };
          }),
          records: current.records.map((record) => record.id === editingRecordId
            ? { ...record, title: recordTitle.trim() || "ä¸€æ¬¡ä½¿ç”¨", itemIds: selectedIds, date: recordDate }
            : record),
        };
      }

      return {
        ...current,
        items: current.items.map((item) => selectedIds.includes(item.id)
          ? {
              ...item,
              useCount: item.useCount + 1,
              status: finishIds.includes(item.id) ? "finished" : item.status,
              finishedAt: finishIds.includes(item.id) ? recordDate : item.finishedAt,
            }
          : item),
        records: [{ id: `record-${Date.now()}`ÛÏ5¶‰ËkºwµçLùí¥Ñ•´¹¹…µ•ôğ½ Ìø(€€€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸±…ÍÍ9…µ”ô‰Á•¹‘¥¹œµÑ…œˆùí¥Ñ•´¹ÕÍ•½Õ¹Ğ€ôôô€À€ü€‹¶'–ú’öÿR ˆ€è€‹’öÿR£’â´‰ôğ½ÍÁ…¸ø(€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸±…ÍÍ9…µ”ô‰¥Ñ•´µµ•Ñ„ˆùím¥Ñ•´¹Í½ÕÉ”°¥Ñ•´¹…Ñ•½Éä°¥Ñ•´¹ÍÁ•t¹™¥±Ñ•È¡	½½±•…¸¤¹©½¥¸ ˆƒ
Ü€ˆ¥ôğ½ÍÁ…¸ø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰¥Ñ•´µÍÕµµ…Éäˆø(€€€€€€€€€€€€€€€€€€€€€€€€ñÍÑÉ½¹œùíµ½¹•ä¡¥Ñ•´¹…µ½Õ¹Ğ¥ôğ½ÍÑÉ½¹œø(€€€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸û–ŞË’öÿR í¥Ñ•´¹ÕÍ•½Õ¹Ñôƒš²„ğ½ÍÁ…¸ø(€€€€€€€€€€€€€€€€€€€€€€€í¥Ñ•´¹ÕÍ•½Õ¹Ğ€ø€À€˜˜€ñÍÁ…¸û¦Š¢º„íµ½¹•ä¡¥Ñ•´¹…µ½Õ¹Ğ€¼¥Ñ•´¹ÕÍ•½Õ¹Ğ¥ô€¼ƒš²„ğ½ÍÁ…¸ùô(€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰¥¹Ù•¹Ñ½Éäµ½¹ÑÉ½±Ìˆø(€€€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰ÕÍ”µ‰ÕÑÑ½¸ˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøÅÕ¥­UÍ”¡¥Ñ•´¹¥¥ôû¢ºÃ–öW’öÿR ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€€€ñ‘•Ñ…¥±Ì±…ÍÍ9…µ”ô‰µ½É”µµ•¹Ôˆø(€€€€€€€€€€€€€€€€€€€€€€€€ñÍÕµµ…Éä…É¥„µ±…‰•°õíƒº‡B¾òh‘í¥Ñ•´¹¹…µ•õôûº‡Bğ½ÍÕµµ…Éäø(€€€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø™¥¹¥Í¡%Ñ•´¡¥Ñ•´¹¥¥ôûR£–º3îOº\ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰‘•±•Ñ”µ…Ñ¥½¸ˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø‘•±•Ñ•%Ñ•´¡¥Ñ•´¹¥¥ôû–"ƒ¦f“&§–Nğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€ğ½‘•Ñ…¥±Ìø(€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€ğ½…ÉÑ¥±”ø(€€€€€€€€€€€€€€€€¤¥ô(€€€€€€€€€€€€€€€í…Ñ¥Ù•%Ñ•µÌ¹±•¹Ñ €ôôô€À€˜˜€ñ‘¥Ø±…ÍÍ9…µ”ô‰•µÁÑäµ…ÉˆøñÍÁ…¸ûŠ^,ğ½ÍÁ…¸øñˆûö»&§¦^Óšjš^Ûšb¿¦ëjğ½ˆøñÍµ…±°ûšŞï’â’îÛ’âs¢–ÿ¾ò3–ÂÇ–>¿’î—–ò–/¢ºÃ–öWš¾?š²‡’öÿR£ğ½Íµ…±°øğ½‘¥Øùô(€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€¥ô((€€€€€€€€€íÙ¥•Ü€ôôô€‰±•‘•Èˆ€˜˜€ (€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰±•‘•ÈµÙ¥•Üˆø(€€€€€€€€€€€€€€ñÍ•Ñ¥½¸±…ÍÍ9…µ”ô‰±•‘•ÈµÍÕµµ…Éäˆø(€€€€€€€€€€€€€€€€ñ‘¥ØøñÍÁ…¸û–£¦£–ŞËº_šâğ½ÍÁ…¸øñÍÑÉ½¹œùíµ½¹•ä¡Í•ÑÑ±•‘Y…±Õ”¥ôğ½ÍÑÉ½¹œøğ½‘¥Øø(€€€€€€€€€€€€€€€€ñ‘¥ØøñÍÁ…¸ûVg’â/j’öÿR£¢ºÃ–öTğ½ÍÁ…¸øñÍÑÉ½¹œùí‘…Ñ„¹É•½É‘Ì¹±•¹Ñ¡ôñÍµ…±°øƒ–nxğ½Íµ…±°øğ½ÍÑÉ½¹œøğ½‘¥Øø(€€€€€€€€€€€€€€€€ñ‘¥ØøñÍÁ…¸û–në–ºk–ò¦R €¼ƒ–’¤ğ½ÍÁ…¸øñÍÑÉ½¹œùíµ½¹•ä¡‘…¥±å	¥±±Ì¥ôğ½ÍÑÉ½¹œøğ½‘¥Øø(€€€€€€€€€€€€€€ğ½Í•Ñ¥½¸ø((€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰Í•µ•¹Ñ•ˆÉ½±”ô‰Ñ…‰±¥ÍĞˆ…É¥„µ±…‰•°ô‹RšÒïÂÿ–"Æìˆø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õí±•‘•ÉQ…ˆ€ôôô€‰É•½É‘Ìˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÉ½±”ô‰Ñ…ˆˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøÍ•Ñ1•‘•ÉQ…ˆ ‰É•½É‘Ìˆ¥ôûšr#–:ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õí±•‘•ÉQ…ˆ€ôôô€‰Í•ÑÑ±•ˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÉ½±”ô‰Ñ…ˆˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøÍ•Ñ1•‘•ÉQ…ˆ ‰Í•ÑÑ±•ˆ¥ôû–ŞË–öKš†Œğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õí±•‘•ÉQ…ˆ€ôôô€‰‰¥±±Ìˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÉ½±”ô‰Ñ…ˆˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøÍ•Ñ1•‘•ÉQ…ˆ ‰‰¥±±Ìˆ¥ôû–Æ–ºÛ¢Ò›–6Tğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€€€í±•‘•ÉQ…ˆ€ôôô€‰É•½É‘Ìˆ€˜˜€ (€€€€€€€€€€€€€€€€ñÍ•Ñ¥½¸±…ÍÍ9…µ”ô‰…±•¹‘…ÈµÁ…¹•°ˆø(€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰…±•¹‘…Èµ¡•…ˆø(€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøµ½Ù•…±•¹‘…É5½¹Ñ  ´Ä¥ô…É¥„µ±…‰•°ô‹’â+’â«šr ˆûŠäğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€ñ‘¥ØøñÍÁ…¸ûRšÒïšr#–:ğ½ÍÁ…¸øñ Èùí…±•¹‘…É5½¹Ñ ¹•ÑÕ±±e•…È ¥÷–æĞí…±•¹‘…É5½¹Ñ ¹•Ñ5½¹Ñ  ¤€¬€Å÷šr ğ½ Èøğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøµ½Ù•…±•¹‘…É5½¹Ñ  Ä¥ô…É¥„µ±…‰•°ô‹’â/’â«šr ˆûŠèğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰…±•¹‘…Èµİ••­‘…åÌˆ…É¥„µ¡¥‘‘•¸ô‰ÑÉÕ”ˆø(€€€€€€€€€€€€€€€€€€€ílŸ’â œ°€Ÿ’ê0œ°€Ÿ’â$œ°€Ÿ–nlœ°€Ÿ’êPœ°€Ÿ–´œ°€Ÿš^”t¹µ…À ¡‘…ä¤€ôø€ñÍÁ…¸­•äõí‘…åôùí‘…åôğ½ÍÁ…¸ø¥ô(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰…±•¹‘…ÈµÉ¥ˆø(€€€€€€€€€€€€€€€€€€€í…±•¹‘…É•±±Ì¹µ…À ¡­•ä°¥¹‘•à¤€ôø­•ä€ü€ (€€€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õí€‘íÍ•±•Ñ•‘…Ñ”€ôôô­•ä€ü€‰Í•±•Ñ•ˆ€è€ˆ‰ô€‘í­•ä€ôôôÑ½‘…ä ¤€ü€‰Ñ½‘…äˆ€è€ˆ‰õôÑåÁ”ô‰‰ÕÑÑ½¸ˆ­•äõí­•åô½¹±¥¬õì ¤€ôøÍ•ÑM•±•Ñ•‘…Ñ”¡­•ä¥ôø(€€€€€€€€€€€€€€€€€€€€€€€€ñˆùí9Õµ‰•È¡­•ä¹Í±¥” ´È¤¥ôğ½ˆø(€€€€€€€€€€€€€€€€€€€€€€€ì¡…±•¹‘…ÉQ½Ñ…±Ím­•åtü¹…±±½…Ñ•€üü€À¤€ø€À€˜˜€ñÍÁ…¸±…ÍÍ9…µ”ô‰…±•¹‘…Èµ…±±½…Ñ•ˆû–"íÍ¡½ÉÑ5½¹•ä¡…±•¹‘…ÉQ½Ñ…±Ím­•åt¹…±±½…Ñ•¥ôğ½ÍÁ…¸ùô(€€€€€€€€€€€€€€€€€€€€€€€ì¡…±•¹‘…ÉQ½Ñ…±Ím­•åtü¹Á…¥€üü€À¤€ø€À€˜˜€ñÍÁ…¸±…ÍÍ9…µ”ô‰…±•¹‘…ÈµÁ…¥ˆû’î`íÍ¡½ÉÑ5½¹•ä¡…±•¹‘…ÉQ½Ñ…±Ím­•åt¹Á…¥¥ôğ½ÍÁ…¸ùô(€€€€€€€€€€€€€€€€€€€€€€€ì¡…±•¹‘…ÉQ½Ñ…±Ím­•åtü¹Á•¹‘¥¹œ€üü€À¤€ø€À€˜˜€ñÍµ…±°ùí…±•¹‘…ÉQ½Ñ…±Ím­•åt¹Á•¹‘¥¹ôƒ²S–úîOº\ğ½Íµ…±°ùô(€€€€€€€€€€€€€€€€€€€€€€ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€¤€è€ñ¤­•äõí‰±…¹¬´‘í¥¹‘•áõô€¼ø¥ô(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰…±•¹‘…Èµ±••¹ˆøñÍÁ…¸øñ¤€¼û–öO–’§–"šF(ğ½ÍÁ…¸øñÍÁ…¸øñ¤€¼û–º{¦fšR¿’î`ğ½ÍÁ…¸øğ½‘¥Øø((€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‘…äµ‘•Ñ…¥°ˆø(€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‘…äµ‘•Ñ…¥°µ¡•…ˆø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥ØøñÍÁ…¸ùíÍ•±•Ñ•‘…Ñ”¹É•Á±…•±° œ´œ°€œ¸œ¥ôğ½ÍÁ…¸øñ Ìû–öOš^—šb;îğ½ Ìøğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‘…äµÑ½Ñ…±ÌˆøñÍÁ…¸û–"šF(ñÍÑÉ½¹œùíµ½¹•ä¡Í•±•Ñ•‘Q½Ñ…±Ì¹…±±½…Ñ•¥ôğ½ÍÑÉ½¹œøğ½ÍÁ…¸øñÍÁ…¸ûšR¿’î`ñÍÑÉ½¹œùíµ½¹•ä¡Í•±•Ñ•‘Q½Ñ…±Ì¹Á…¥¥ôğ½ÍÑÉ½¹œøğ½ÍÁ…¸øğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‘…äµ‘•Ñ…¥°µÉ¥ˆø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€€€ñ Ğû–öO–’§–"šF(ğ½ Ğø(€€€€€€€€€€€€€€€€€€€€€€€íÍ•±•Ñ•‘I•½É‘Ì¹µ…À ¡É•½É¤€ôøì(€€€€€€€€€€€€€€€€€€€€€€€€€½¹ÍĞÍ•ÑÑ±•‘A…ÉÑÌ€ôÉ•½É¹¥Ñ•µ%‘Ì¹µ…À ¡¥¤€ôø¥Ñ•µ	å%¡¥¤¤¹™¥±Ñ•È ¡¥Ñ•´¤è¥Ñ•´¥ÌMÑ½­%Ñ•´€ôø	½½±•…¸¡¥Ñ•´¤¤ì(€€€€€€€€€€€€€€€€€€€€€€€€€½¹ÍĞ…±±½…Ñ•€ôÍ•ÑÑ±•‘A…ÉÑÌ¹É•‘Õ” ¡ÍÕ´°¥Ñ•´¤€ôøÍÕ´€¬€¡¥Ñ•´¹ÍÑ…ÑÕÌ€ôôô€‰™¥¹¥Í¡•ˆ€ü¥Ñ•´¹…µ½Õ¹Ğ€¼5…Ñ ¹µ…à Ä°¥Ñ•´¹ÕÍ•½Õ¹Ğ¤€è€À¤°€À¤ì(€€€€€€€€€€€€€€€€€€€€€€€€€½¹ÍĞÁ•¹‘¥¹œ€ôÍ•ÑÑ±•‘A…ÉÑÌ¹Í½µ” ¡¥Ñ•´¤€ôø¥Ñ•´¹ÍÑ…ÑÕÌ€„ôô€‰™¥¹¥Í¡•ˆ¤ì(€€€€€€€€€€€€€€€€€€€€€€€€€É•ÑÕÉ¸€ñ…ÉÑ¥±”­•äõíÉ•½É¹¥‘ôøñ‘¥ØøñˆùíÉ•½É¹Ñ¥Ñ±•ôğ½ˆøñÍµ…±°ùíÉ•½É‘Q¥µ”¡É•½É¹‘…Ñ”¥ôƒ
ÜíÍ•ÑÑ±•‘A…ÉÑÌ¹µ…À ¡¥Ñ•´¤€ôø¥Ñ•´¹¹…µ”¤¹©½¥¸ Ÿœ¥ôğ½Íµ…±°øğ½‘¥ØøñÍÑÉ½¹œùíÁ•¹‘¥¹œ€˜˜…±±½…Ñ•€ôôô€À€ü€‹–úîOº\ˆ€èµ½¹•ä¡…±±½…Ñ•¥ôğ½ÍÑÉ½¹œøğ½…ÉÑ¥±”øì(€€€€€€€€€€€€€€€€€€€€€€€ô¥ô(€€€€€€€€€€€€€€€€€€€€€€€í‘…Ñ„¹‰¥±±Ì¹™¥±Ñ•È ¡‰¥±°¤€ôøÍ•±•Ñ•‘…Ñ”€øô‘…Ñ•-•ä¡‰¥±°¹‘…Ñ”¤€˜˜Í•±•Ñ•‘…Ñ”€ğôÍ¡¥™Ñ…Ñ”¡‘…Ñ•-•ä¡‰¥±°¹‘…Ñ”¤°‰¥±°¹‘…åÌ€´€Ä¤¤¹µ…À ¡‰¥±°¤€ôø€ (€€€€€€€€€€€€€€€€€€€€€€€€€€ñ…ÉÑ¥±”­•äõíÍ¡…É”´‘í‰¥±°¹¥‘õôøñ‘¥Øøñˆùí‰¥±°¹¹…µ•ôğ½ˆøñÍµ…±°û–Æ–ºÛ¢Ò›–6Tƒ
Üƒ²°í5…Ñ ¹É½Õ¹ ¡‘…Ñ•É½µ-•ä¡Í•±•Ñ•‘…Ñ”¤¹•ÑQ¥µ” ¤€´‘…Ñ•É½µ-•ä¡‘…Ñ•-•ä¡‰¥±°¹‘…Ñ”¤¤¹•ÑQ¥µ” ¤¤€¼€àØĞÀÀÀÀÀ¤€¬€Åôƒ–’¤ğ½Íµ…±°øğ½‘¥ØøñÍÑÉ½¹œùíµ½¹•ä¡‰¥±°¹…µ½Õ¹Ğ€¼‰¥±°¹‘…åÌ¥ôğ½ÍÑÉ½¹œøğ½…ÉÑ¥±”ø(€€€€€€€€€€€€€€€€€€€€€€€€¤¥ô(€€€€€€€€€€€€€€€€€€€€€€€íÍ•±•Ñ•‘I•½É‘Ì¹±•¹Ñ €ôôô€À€˜˜‘…Ñ„¹‰¥±±Ì¹™¥±Ñ•È ¡‰¥±°¤€ôøÍ•±•Ñ•‘…Ñ”€øô‘…Ñ•-•ä¡‰¥±°¹‘…Ñ”¤€˜˜Í•±•Ñ•‘…Ñ”€ğôÍ¡¥™Ñ…Ñ”¡‘…Ñ•-•ä¡‰¥±°¹‘…Ñ”¤°‰¥±°¹‘…åÌ€´€Ä¤¤¹±•¹Ñ €ôôô€À€˜˜€ñÀû–öO–’§šÊ‡šr'–"šF+¢ºÃ–öTğ½Àùô(€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€€€ñ Ğû–º{¦fšR¿’î`ğ½ Ğø(€€€€€€€€€€€€€€€€€€€€€€€íÍ•±•Ñ•‘AÕÉ¡…Í•Ì¹µ…À ¡¥Ñ•´¤€ôø€ñ…ÉÑ¥±”­•äõí¥Ñ•´¹¥‘ôøñ‘¥Øøñˆùí¥Ñ•´¹¹…µ•ôğ½ˆøñÍµ…±°ùí¥Ñ•´¹…Ñ•½Éåôğ½Íµ…±°øğ½‘¥ØøñÍÑÉ½¹œùíµ½¹•ä¡¥Ñ•´¹…µ½Õ¹Ğ¥ôğ½ÍÑÉ½¹œøğ½…ÉÑ¥±”ø¥ô(€€€€€€€€€€€€€€€€€€€€€€€íÍ•±•Ñ•‘	¥±±Ì¹µ…À ¡‰¥±°¤€ôø€ñ…ÉÑ¥±”­•äõí‰¥±°¹¥‘ôøñ‘¥Øøñˆùí‰¥±°¹¹…µ•ôğ½ˆøñÍµ…±°ùí‰¥±°¹‘…åÍôƒ–’§¢Ò›šr|ğ½Íµ…±°øğ½‘¥ØøñÍÑÉ½¹œùíµ½¹•ä¡‰¥±°¹…µ½Õ¹Ğ¥ôğ½ÍÑÉ½¹œøğ½…ÉÑ¥±”ø¥ô(€€€€€€€€€€€€€€€€€€€€€€€íÍ•±•Ñ•‘AÕÉ¡…Í•Ì¹±•¹Ñ €ôôô€À€˜˜Í•±•Ñ•‘	¥±±Ì¹±•¹Ñ €ôôô€À€˜˜€ñÀû–öO–’§šÊ‡šr'–º{¦fšR¿’î`ğ½Àùô(€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€ğ½Í•Ñ¥½¸ø(€€€€€€€€€€€€€€¥ô((€€€€€€€€€€€€€í±•‘•ÉQ…ˆ€ôôô€‰Í•ÑÑ±•ˆ€˜˜€ (€€€€€€€€€€€€€€€€ñÍ•Ñ¥½¸±…ÍÍ9…µ”ô‰±•‘•Èµ±¥ÍĞÍ•ÑÑ±•µ±¥ÍĞˆø(€€€€€€€€€€€€€€€€€í™¥¹¥Í¡•‘%Ñ•µÌ¹µ…À ¡¥Ñ•´¤€ôø€ (€€€€€€€€€€€€€€€€€€€€ñ…ÉÑ¥±”­•äõí¥Ñ•´¹¥‘ôø(€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸±…ÍÍ9…µ”ô‰Í•ÑÑ±•µ¡•¬ˆûŠrLğ½ÍÁ…¸ø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Øøñ Ìùí¥Ñ•´¹¹…µ•ôğ½ ÌøñÀùíµ½¹•ä¡¥Ñ•´¹…µ½Õ¹Ğ¥ôƒÜí¥Ñ•´¹ÕÍ•½Õ¹Ñôƒš²„ğ½Àøğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰Í•ÑÑ±•µÍ¥‘”ˆøñÍÑÉ½¹œùíµ½¹•ä¡¥Ñ•´¹…µ½Õ¹Ğ€¼5…Ñ ¹µ…à Ä°¥Ñ•´¹ÕÍ•½Õ¹Ğ¤¥ôñÍµ…±°ø¿š²„ğ½Íµ…±°øğ½ÍÑÉ½¹œøñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø‘•±•Ñ•%Ñ•´¡¥Ñ•´¹¥¥ôû–"ƒ¦fğ½‰ÕÑÑ½¸øğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€ğ½…ÉÑ¥±”ø(€€€€€€€€€€€€€€€€€€¤¥ô(€€€€€€€€€€€€€€€€€í™¥¹¥Í¡•‘%Ñ•µÌ¹±•¹Ñ €ôôô€À€˜˜€ñ‘¥Ø±…ÍÍ9…µ”ô‰•µÁÑäµ…ÉˆøñÍÁ…¸ûŠrLğ½ÍÁ…¸øñˆû¢şcšÊ‡šr'–öKš†j&§–Nğ½ˆøñÍµ…±°ûR£–º3îOº_–B;¾ò3îOšzs’òkšRÛ–r£¢şg¦3ğ½Íµ…±°øğ½‘¥Øùô(€€€€€€€€€€€€€€€€ğ½Í•Ñ¥½¸ø(€€€€€€€€€€€€€€¥ô((€€€€€€€€€€€€€í±•‘•ÉQ…ˆ€ôôô€‰‰¥±±Ìˆ€˜˜€ (€€€€€€€€€€€€€€€€ñÍ•Ñ¥½¸±…ÍÍ9…µ”ô‰‰¥±°µÁ…¹•°ˆø(€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰¥±°µÁ…¹•°µ¡•…ˆøñÀûšÂÓ¢ÒçR×¢ÒçšÂS¶'š2'¢Ò›šr–’§šVÃ–æÏ–vğ½Àøñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø½Á•¹A…¹•° ‰‰¥±°ˆ¥ôû¾ò,ƒšŞï’â¦†äğ½‰ÕÑÑ½¸øğ½‘¥Øø(€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰¥±°µÉ¥ˆø(€€€€€€€€€€€€€€€€€€€í‘…Ñ„¹‰¥±±Ì¹µ…À ¡‰¥±°¤€ôø€ (€€€€€€€€€€€€€€€€€€€€€€ñ…ÉÑ¥±”­•äõí‰¥±°¹¥‘ôø(€€€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸±…ÍÍ9…µ”ô‰‰¥±°µµ…É¬ˆû¢Ò˜ğ½ÍÁ…¸ø(€€€€€€€€€€€€€€€€€€€€€€€€ñ‘¥ØøñÍµ…±°ùí‰¥±°¹‘…åÍôƒ–’§¢Ò›šr|ğ½Íµ…±°øñ Ìùí‰¥±°¹¹…µ•ôğ½ ÌøñÀùíµ½¹•ä¡‰¥±°¹…µ½Õ¹Ğ¥ôƒÜí‰¥±°¹‘…åÍôƒ–’¤ğ½Àøğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰¥±°µÍ¥‘”ˆøñÍÑÉ½¹œùíµ½¹•ä¡‰¥±°¹…µ½Õ¹Ğ€¼‰¥±°¹‘…åÌ¥ôñÍµ…±°ø¿–’¤ğ½Íµ…±°øğ½ÍÑÉ½¹œøñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø‘•±•Ñ•	¥±°¡‰¥±°¹¥¥ôû–"ƒ¦fğ½‰ÕÑÑ½¸øğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€ğ½…ÉÑ¥±”ø(€€€€€€€€€€€€€€€€€€€€¤¥ô(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€ğ½Í•Ñ¥½¸ø(€€€€€€€€€€€€€€¥ô(€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€¥ô(€€€€€€€€ğ½‘¥Øø(€€€€€€ğ½Í•Ñ¥½¸ø((€€€€€€ñ¹…Ø±…ÍÍ9…µ”ô‰‰½ÑÑ½´µ¹…Øˆ…É¥„µ±…‰•°ô‹š&/šrë®¿’âï¢š–*¢ôˆø(€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õíÙ¥•Ü€ôôô€‰Ñ½‘…äˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø¹…Ù¥…Ñ” ‰Ñ½‘…äˆ¥ôøñÍÁ…¸ûŠ2ğ½ÍÁ…¸øñˆûš^—–âàğ½ˆøğ½‰ÕÑÑ½¸ø(€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õíÙ¥•Ü€ôôô€‰¥Ñ•µÌˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø¹…Ù¥…Ñ” ‰¥Ñ•µÌˆ¥ôøñÍÁ…¸ûŠZ„ğ½ÍÁ…¸øñˆûö»&§¦^Ğğ½ˆøğ½‰ÕÑÑ½¸ø(€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰É•½Éµ™…ˆˆÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø½Á•¹A…¹•° ‰¥Ñ•´ˆ¥ôøñÍÁ…¸û¾ò,ğ½ÍÁ…¸øñˆûšŞï–*ƒ&§–Nğ½ˆøğ½‰ÕÑÑ½¸ø(€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”õíÙ¥•Ü€ôôô€‰±•‘•Èˆ€ü€‰…Ñ¥Ù”ˆ€è€ˆ‰ôÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôø¹…Ù¥…Ñ” ‰±•‘•Èˆ¥ôøñÍÁ…¸ûŠ&„ğ½ÍÁ…¸øñˆûRšÒïÂüğ½ˆøğ½‰ÕÑÑ½¸ø(€€€€€€ğ½¹…Øø((€€€€€íÁ…¹•°€˜˜€ (€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰µ½‘…°µ‰…­‘É½ÀˆÉ½±”ô‰ÁÉ•Í•¹Ñ…Ñ¥½¸ˆ½¹5½ÕÍ•½İ¸õì ¤€ôøÍ•ÑA…¹•°¡¹Õ±°¥ôø(€€€€€€€€€€ñÍ•Ñ¥½¸±…ÍÍ9…µ”ô‰™½É´µÁ…¹•°ˆÉ½±”ô‰‘¥…±½œˆ…É¥„µµ½‘…°ô‰ÑÉÕ”ˆ…É¥„µ±…‰•±±•‘‰äô‰Á…¹•°µÑ¥Ñ±”ˆ½¹5½ÕÍ•½İ¸õì¡•Ù•¹Ğ¤€ôø•Ù•¹Ğ¹ÍÑ½ÁAÉ½Á……Ñ¥½¸ ¥ôø(€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰™½É´µ¡•…‘•Èˆø(€€€€€€€€€€€€€€ñ‘¥ØøñÀùíÁ…¹•°€ôôô€‰¥Ñ•´ˆ€ü€‹šRÛ¢şoö»&§¦^Ğˆ€èÁ…¹•°€ôôô€‰É•½Éˆ€ü€¡•‘¥Ñ¥¹I•½É‘%€ü€‹¢ÂšVÓ–ŞËšr'¢ºÃ–öTˆ€è€‹’âš²‡¦'––ôˆ¤€è€‹š2'–’§š‹š‹–"‰ôğ½Àøñ È¥ô‰Á…¹•°µÑ¥Ñ±”ˆùíÁ…¹•°€ôôô€‰¥Ñ•´ˆ€ü€‹šŞï’â’îØˆ€èÁ…¹•°€ôôô€‰É•½Éˆ€ü€¡•‘¥Ñ¥¹I•½É‘%€ü€‹ò[¢úG¢ºÃ–öTˆ€è€‹–’k¦'¢ºÃ–öTˆ¤€è€‹šŞï’â¦†ç–Æ–ºÛ¢Ò›–6T‰ôğ½ Èøğ½‘¥Øø(€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ½¹±¥¬õì ¤€ôøÍ•ÑA…¹•°¡¹Õ±°¥ô…É¥„µ±…‰•°ô‹–Ï¦^´ˆû\ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€ğ½‘¥Øø((€€€€€€€€€€€íÁ…¹•°€ôôô€‰¥Ñ•´ˆ€˜˜€ (€€€€€€€€€€€€€€ñ™½É´½¹MÕ‰µ¥Ğõí…‘‘%Ñ•µôø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û’âs¢–ÿ–>¯’î’æ ğ½ÍÁ…¸øñ¥¹ÁÕĞ…ÕÑ½½ÕÌÙ…±Õ”õí¥Ñ•µ9…µ•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ%Ñ•µ9…µ”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÁ±…•¡½±‘•Èô‹’ú/–š¾òk–¢–¢¢>pˆÉ•ÅÕ¥É•€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰™¥•±µÉ½Üˆø(€€€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û’æÃ’ê–’k–ÂG¦JÄğ½ÍÁ…¸øñ‘¥Ø±…ÍÍ9…µ”ô‰¥¹ÁÕĞµİ¥Ñ µÕ¹¥Ğˆøñ¤û
”ğ½¤øñ¥¹ÁÕĞÑåÁ”ô‰¹Õµ‰•Èˆ¥¹ÁÕÑ5½‘”ô‰‘•¥µ…°ˆµ¥¸ôˆÀ¸ÀÄˆÍÑ•ÀôˆÀ¸ÀÄˆÙ…±Õ”õí¥Ñ•µµ½Õ¹Ñô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ%Ñ•µµ½Õ¹Ğ¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÁ±…•¡½±‘•ÈôˆÀ¸ÀÀˆÉ•ÅÕ¥É•€¼øğ½‘¥Øøğ½±…‰•°ø(€€€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸ûšRû–r£–N«’âÆìğ½ÍÁ…¸øñÍ•±•ĞÙ…±Õ”õí¥Ñ•µ…Ñ•½Éåô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ%Ñ•µ…Ñ•½Éä¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”…Ì%Ñ•µ…Ñ•½Éä¥ôøñ½ÁÑ¥½¸û¦šv@ğ½½ÁÑ¥½¸øñ½ÁÑ¥½¸ûš^—R ğ½½ÁÑ¥½¸øñ½ÁÑ¥½¸û–Û’îXğ½½ÁÑ¥½¸øğ½Í•±•Ğøğ½±…‰•°ø(€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸ûšR¿’îcš^—šr|ğ½ÍÁ…¸øñ¥¹ÁÕĞÑåÁ”ô‰‘…Ñ”ˆÙ…±Õ”õí¥Ñ•µ…Ñ•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ%Ñ•µ…Ñ”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÉ•ÅÕ¥É•€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰ÍÕ‰µ¥Ğµ‰ÕÑÑ½¸ˆÑåÁ”ô‰ÍÕ‰µ¥ĞˆûšRÛ¢şoö»&§¦^Ğğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ğ½™½É´ø(€€€€€€€€€€€€¥ô((€€€€€€€€€€€íÁ…¹•°€ôôô€‰É•½Éˆ€˜˜€ (€€€€€€€€€€€€€€ñ™½É´½¹MÕ‰µ¥ĞõíÍ…Ù•I•½É‘ôø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û¢şgš²‡šb¿’î’æ ğ½ÍÁ…¸øñ¥¹ÁÕĞÙ…±Õ”õíÉ•½É‘Q¥Ñ±•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•ÑI•½É‘Q¥Ñ±”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÁ±…•¡½±‘•Èô‹’ú/–š¾òk’î+–’§šfk¦–´ˆ€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û’öÿR£š^—šr–J3š^Û¦^Ğğ½ÍÁ…¸øñ¥¹ÁÕĞÑåÁ”ô‰‘…Ñ•Ñ¥µ”µ±½…°ˆÙ…±Õ”õíÉ•½É‘…Ñ•Q¥µ•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•ÑI•½É‘…Ñ•Q¥µ”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÉ•ÅÕ¥É•€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ™¥•±‘Í•Ğø(€€€€€€€€€€€€€€€€€€ñ±••¹û–.û¦'¢şgš²‡R£–"Ãj’âs¢–üğ½±••¹ø(€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰¡•¬µ±¥ÍĞˆø(€€€€€€€€€€€€€€€€€€€íÉ•½É‘¡½¥•%Ñ•µÌ¹µ…À ¡¥Ñ•´¤€ôøì(€€€€€€€€€€€€€€€€€€€€€½¹ÍĞ¡•­•€ôÍ•±•Ñ•‘%‘Ì¹¥¹±Õ‘•Ì¡¥Ñ•´¹¥¤ì(€€€€€€€€€€€€€€€€€€€€€É•ÑÕÉ¸€ (€€€€€€€€€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”õí¡•¬µÉ½Ü€‘í¡•­•€ü€‰¡•­•ˆ€è€ˆ‰õô­•äõí¥Ñ•´¹¥‘ôø(€€€€€€€€€€€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸ÑåÁ”ô‰‰ÕÑÑ½¸ˆ±…ÍÍ9…µ”ô‰¥Ñ•´µ¡•¬ˆ½¹±¥¬õì ¤€ôøÑ½±•M•±•Ñ•¡¥Ñ•´¹¥¥ô…É¥„µÁÉ•ÍÍ•õí¡•­•‘ôø(€€€€€€€€€€€€€€€€€€€€€€€€€€€€ñÍÁ…¸ùí¡•­•€ü€‹ŠrLˆ€è€ˆ‰ôğ½ÍÁ…¸øñˆùí¥Ñ•´¹¹…µ•ôğ½ˆøñÍµ…±°û–ŞËî?R£¢şí¥Ñ•´¹ÕÍ•½Õ¹Ñôƒš²„ğ½Íµ…±°ø(€€€€€€€€€€€€€€€€€€€€€€€€€€ğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€€€€€€€€€€€€í¡•­•€˜˜€…•‘¥Ñ¥¹I•½É‘%€˜˜€ñ±…‰•°±…ÍÍ9…µ”ô‰™¥¹¥Í µ¡•¬ˆøñ¥¹ÁÕĞÑåÁ”ô‰¡•­‰½àˆ¡•­•õí™¥¹¥Í¡%‘Ì¹¥¹±Õ‘•Ì¡¥Ñ•´¹¥¥ô½¹¡…¹”õì ¤€ôøÑ½±•¥¹¥Í¡•¡¥Ñ•´¹¥¥ô€¼øƒ¢şgš²‡š¶––÷R£–º0ğ½±…‰•°ùô(€€€€€€€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€€€€€€€¤ì(€€€€€€€€€€€€€€€€€€€ô¥ô(€€€€€€€€€€€€€€€€€€€íÉ•½É‘¡½¥•%Ñ•µÌ¹±•¹Ñ €ôôô€À€˜˜€ñÀ±…ÍÍ9…µ”ô‰¹¼µ¥Ñ•µÌˆûö»&§¦^Ó¢şcšÊ‡šr'’âs¢–ÿ¾ò3¢¾ß–#šŞï’â’îÛğ½Àùô(€€€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€ğ½™¥•±‘Í•Ğø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰ÍÕ‰µ¥Ğµ‰ÕÑÑ½¸ˆÑåÁ”ô‰ÍÕ‰µ¥Ğˆ‘¥Í…‰±•õíÍ•±•Ñ•‘%‘Ì¹±•¹Ñ €ôôô€Áôùí•‘¥Ñ¥¹I•½É‘%€ü€‹’şw–¶c’ş»šRäˆ€èƒš>C’ê“šr³š²‡’öÿR ‘íÍ•±•Ñ•‘%‘Ì¹±•¹Ñ €ø€À€üƒ¾ò ‘íÍ•±•Ñ•‘%‘Ì¹±•¹Ñ¡ôƒ¦†ç¾ò%€€è€ˆ‰õôğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ğ½™½É´ø(€€€€€€€€€€€€¥ô((€€€€€€€€€€€íÁ…¹•°€ôôô€‰‰¥±°ˆ€˜˜€ (€€€€€€€€€€€€€€ñ™½É´½¹MÕ‰µ¥Ğõí…‘‘	¥±±ôø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û¢Ò›–6W–B7Àğ½ÍÁ…¸øñ¥¹ÁÕĞ…ÕÑ½½ÕÌÙ…±Õ”õí‰¥±±9…µ•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ	¥±±9…µ”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÁ±…•¡½±‘•Èô‹’ú/–š¾òhÄËšr#R×¢ÒäˆÉ•ÅÕ¥É•€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰™¥•±µÉ½Üˆø(€€€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û’â–Ç–’k–ÂG¦JÄğ½ÍÁ…¸øñ‘¥Ø±…ÍÍ9…µ”ô‰¥¹ÁÕĞµİ¥Ñ µÕ¹¥Ğˆøñ¤û
”ğ½¤øñ¥¹ÁÕĞÑåÁ”ô‰¹Õµ‰•Èˆ¥¹ÁÕÑ5½‘”ô‰‘•¥µ…°ˆµ¥¸ôˆÀ¸ÀÄˆÍÑ•ÀôˆÀ¸ÀÄˆÙ…±Õ”õí‰¥±±µ½Õ¹Ñô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ	¥±±µ½Õ¹Ğ¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÁ±…•¡½±‘•ÈôˆÀ¸ÀÀˆÉ•ÅÕ¥É•€¼øğ½‘¥Øøğ½±…‰•°ø(€€€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û¢şg’âšr–’k–ÂG–’¤ğ½ÍÁ…¸øñ‘¥Ø±…ÍÍ9…µ”ô‰¥¹ÁÕĞµİ¥Ñ µÕ¹¥ĞÉ¥¡ĞµÕ¹¥Ğˆøñ¥¹ÁÕĞÑåÁ”ô‰¹Õµ‰•Èˆ¥¹ÁÕÑ5½‘”ô‰¹Õµ•É¥Œˆµ¥¸ôˆÄˆÍÑ•ÀôˆÄˆÙ…±Õ”õí‰¥±±…åÍô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ	¥±±…åÌ¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÉ•ÅÕ¥É•€¼øñ¤û–’¤ğ½¤øğ½‘¥Øøğ½±…‰•°ø(€€€€€€€€€€€€€€€€ğ½‘¥Øø(€€€€€€€€€€€€€€€€ñ±…‰•°øñÍÁ…¸û¢Ò›šr–ò–/š^—šr|ğ½ÍÁ…¸øñ¥¹ÁÕĞÑåÁ”ô‰‘…Ñ”ˆÙ…±Õ”õí‰¥±±…Ñ•ô½¹¡…¹”õì¡•Ù•¹Ğ¤€ôøÍ•Ñ	¥±±…Ñ”¡•Ù•¹Ğ¹Ñ…É•Ğ¹Ù…±Õ”¥ôÉ•ÅÕ¥É•€¼øğ½±…‰•°ø(€€€€€€€€€€€€€€€€ñ‘¥Ø±…ÍÍ9…µ”ô‰‰¥±°µÁÉ•Ù¥•ÜˆøñÍÁ…¸û–æÏ–vš¾?–’¤ğ½ÍÁ…¸øñÍÑÉ½¹œùí9Õµ‰•È¡‰¥±±µ½Õ¹Ğ¤€ø€À€˜˜9Õµ‰•È¡‰¥±±…åÌ¤€ø€À€üµ½¹•ä¡9Õµ‰•È¡‰¥±±µ½Õ¹Ğ¤€¼9Õµ‰•È¡‰¥±±…åÌ¤¤€è€‹
”À¸ÀÀ‰ôğ½ÍÑÉ½¹œøğ½‘¥Øø(€€€€€€€€€€€€€€€€ñ‰ÕÑÑ½¸±…ÍÍ9…µ”ô‰ÍÕ‰µ¥Ğµ‰ÕÑÑ½¸ˆÑåÁ”ô‰ÍÕ‰µ¥Ğˆû’şw–¶c¢şg–òƒ¢Ò›–6Tğ½‰ÕÑÑ½¸ø(€€€€€€€€€€€€€€ğ½™½É´ø(€€€€€€€€€€€€¥ô(€€€€€€€€€€ğ½Í•Ñ¥½¸ø(€€€€€€€€ğ½‘¥Øø(€€€€€€¥ô(€€€€ğ½µ…¥¸ø(€€¤ì)ô