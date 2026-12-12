"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type ItemCategory = "食材" | "日用" | "其他";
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
  const [recordTitle, setRecordTitle] = useState("今天这顿");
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
      setRecordTitle("今天这顿");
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
    setItemCategory("食材");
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
            ? { ...record, title: recordTitle.trim() || "一次使用", itemIds: selectedIds, date: recordDate }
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
        records: [{ id: `record-${Date.now()}`, title: recordTitle.trim() || "一次使用", itemIds: selectedIds, date: recordDate }, ...current.records],
      };
    });
    setPanel(null);
    setEditingRecordId(null);
    if (!editingRecordId) setView("today");
  }

  function quickUse(id: string) {
    setData((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id ? { ...item, useCount: item.useCount + 1 } : item),
      records: [{ id: `record-${Date.now()}`, title: "快速记录", itemIds: [id], date: nowTimestamp() }, ...current.records],
    }));
  }

  function finishItem(id: string) {
    setData((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id
        ? { ...item, status: "finished", useCount: Math.max(1, item.useCount), finishedAt: today() }
        : item),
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
  }

  function deleteBill(id: string) {
    const bill = data.bills.find((value) => value.id === id);
    if (!bill || !window.confirm(`确定删除“${bill.name}”吗？`)) return;
    setData((current) => ({ ...current, bills: current.bills.filter((value) => value.id !== id) }));
  }

  function addBill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(billAmount);
    const days = Math.max(1, Math.round(Number(billDays)));
    if (!billName.trim() || amount <= 0 || !days) return;
    setData((current) => ({
      ...current,
      bills: [{ id: `bill-${Date.now()}`, name: billName.trim(), amount, days, date: billDate }, ...current.bills],
    }));
    setBillName("");
    setBillAmount("");
    setBillDays("30");
    setBillDate(today());
    setPanel(null);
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
          <div className="header-tools">
            {view === "items" && <button className="quiet-action" type="button" onClick={() => openPanel("item")}>＋ 添加物品</button>}
            <button className="avatar" type="button" aria-label="本机数据">本机</button>
          </div>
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
                  {recentRecords.slice(0, 6).map((record) => (
                    <article key={record.id}>
                      <time><b>{recordDay(record.date)}</b><span>{recordTime(record.date)}</span></time>
                      <div><h4>{record.title}</h4><p>{record.itemIds.map((id) => itemById(id)?.name).filter(Boolean).join("、") || "物品已移除"}</p></div>
                      <div className="usage-row-actions"><span>{record.itemIds.length} 样</span><button type="button" onClick={() => editRecord(record)}>编辑</button></div>
                    </article>
                  ))}
                  {recentRecords.length === 0 && <div className="usage-empty">这个时间段还没有使用记录</div>}
                </div>
              </section>
            </div>
          )}

          {view === "items" && (
            <div className="items-view">
              <div className="inventory-toolbar">
                <button type="button" onClick={() => openPanel("record")}><span>✓</span> 多选记录</button>
              </div>
              <div className="inventory-grid">
                {activeItems.map((item) => (
                  <article className="inventory-card compact-inventory-card" key={item.id}>
                    <span className={`item-glyph large ${categoryClass(item.category)}`}>{item.name.slice(0, 1)}</span>
                    <div className="inventory-main">
                      <div className="inventory-name-line">
                        <h3>{item.name}</h3>
                        <span className="pending-tag">{item.useCount === 0 ? "等待使用" : "使用中"}</span>
                      </div>
                      <span className="item-meta">{[item.source, item.category, item.spec].filter(Boolean).join(" · ")}</span>
                      <div className="item-summary">
                        <strong>{money(item.amount)}</strong>
                        <span>已使用 {item.useCount} 次</span>
                        {item.useCount > 0 && <span>预计 {money(item.amount / item.useCount)} / 次</span>}
                      </div>
                    </div>
                    <div className="inventory-controls">
                      <button className="use-button" type="button" onClick={() => quickUse(item.id)}>记录使用</button>
                      <details className="more-menu">
                        <summary aria-label={`管理：${item.name}`}>管理</summary>
                        <div>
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
                          const allocated = settledParts.reduce((sum, item) => sum + (item.status === "finished" ? item.amount / Math.max(1, item.useCount) : 0), 0);
                          const pending = settledParts.some((item) => item.status !== "finished");
                          return <article key={record.id}><div><b>{record.title}</b><small>{recordTime(record.date)} · {settledParts.map((item) => item.name).join('、')}</small></div><strong>{pending && allocated === 0 ? "待结算" : money(allocated)}</strong></article>;
                        })}
                        {data.bills.filter((bill) => selectedDate >= dateKey(bill.date) && selectedDate <= shiftDate(dateKey(bill.date), bill.days - 1)).map((bill) => (
                          <article key={`share-${bill.id}`}><div><b>{bill.name}</b><small>居家账单 · 第 {Math.round((dateFromKey(selectedDate).getTime() - dateFromKey(dateKey(bill.date)).getTime()) / 86400000) + 1} 天</small></div><strong>{money(bill.amount / bill.days)}</strong></article>
                        ))}
                        {selectedRecords.length === 0 && data.bills.filter((bill) => selectedDate >= dateKey(bill.date) && selectedDate <= shiftDate(dateKey(bill.date), bill.days - 1)).length === 0 && <p>当天没有分摊记录</p>}
                      </div>

                      <div>
                        <h4>实际支付</h4>
                        {selectedPurchases.map((item) => <article key={item.id}><div><b>{item.name}</b><small>{item.category}</small></div><strong>{money(item.amount)}</strong></article>)}
                        {selectedBills.map((bill) => <article key={bill.id}><div><b>{bill.name}</b><small>{bill.days} 天账期</small></div><strong>{money(bill.amount)}</strong></article>)}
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
                      <div><h3>{item.name}</h3><p>{money(item.amount)} ÷ {item.useCount} 次</p></div>
                      <div className="settled-side"><strong>{money(item.amount / Math.max(1, item.useCount))}<small>/次</small></strong><button type="button" onClick={() => deleteItem(item.id)}>删除</button></div>
                    </article>
                  ))}
                  {finishedItems.length === 0 && <div className="empty-card"><span>✓</span><b>还没有归档的物品</b><small>用完结算后，结果会收在这里。</small></div>}
                </section>
              )}

              {ledgerTab === "bills" && (
                <section className="bill-panel">
                  <div className="bill-panel-head"><p>水费、电费、燃气等按账期天数平均。</p><button type="button" onClick={() => openPanel("bill")}>＋ 添一项</button></div>
                  <div className="bill-grid">
                    {data.bills.map((bill) => (
                      <article key={bill.id}>
                        <span className="bill-mark">账</span>
                        <div><small>{bill.days} 天账期</small><h3>{bill.name}</h3><p>{money(bill.amount)} ÷ {bill.days} 天</p></div>
                        <div className="bill-side"><strong>{money(bill.amount / bill.days)}<small>/天</small></strong><button type="button" onClick={() => deleteBill(bill.id)}>删除</button></div>
                      </article>
                    ))}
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
              <div><p>{panel === "item" ? "收进置物间" : panel === "record" ? (editingRecordId ? "调整已有记录" : "一次选好") : "按天慢慢分"}</p><h2 id="panel-title">{panel === "item" ? "添一件" : panel === "record" ? (editingRecordId ? "编辑记录" : "多选记录") : "添一项居家账单"}</h2></div>
              <button type="button" onClick={() => setPanel(null)} aria-label="关闭">×</button>
            </div>

            {panel === "item" && (
              <form onSubmit={addItem}>
                <label><span>东西叫什么</span><input autoFocus value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="例如：娃娃菜" required /></label>
                <div className="field-row">
                  <label><span>买了多少钱</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={itemAmount} onChange={(event) => setItemAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>放在哪一类</span><select value={itemCategory} onChange={(event) => setItemCategory(event.target.value as ItemCategory)}><option>食材</option><option>日用</option><option>其他</option></select></label>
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

            {panel === "bill" && (
              <form onSubmit={addBill}>
                <label><span>账单名称</span><input autoFocus value={billName} onChange={(event) => setBillName(event.target.value)} placeholder="例如：12月电费" required /></label>
                <div className="field-row">
                  <label><span>一共多少钱</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>这一期多少天</span><div className="input-with-unit right-unit"><input type="number" inputMode="numeric" min="1" step="1" value={billDays} onChange={(event) => setBillDays(event.target.value)} required /><i>天</i></div></label>
                </div>
                <label><span>账期开始日期</span><input type="date" value={billDate} onChange={(event) => setBillDate(event.target.value)} required /></label>
                <div className="bill-preview"><span>平均每天</span><strong>{Number(billAmount) > 0 && Number(billDays) > 0 ? money(Number(billAmount) / Number(billDays)) : "¥0.00"}</strong></div>
                <button className="submit-button" type="submit">保存这张账单</button>
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
