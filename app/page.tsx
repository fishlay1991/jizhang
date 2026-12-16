"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { orderRegions, readProduct, knownName, readExpense } from "./order-ocr.mjs";

type ItemCategory = "食材" | "日用" | "其他";
type ItemStatus = "active" | "finished";
type UsePlan = "unknown" | "known";
type BillMode = "postpaid" | "prepaid";
type View = "today" | "items" | "ledger";
type LedgerTab = "records" | "meals" | "settled" | "bills";
type Meal = "早餐"|"午餐"|"晚餐"|"加餐"|"不计入";
type Dining = "自己做饭"|"外卖外食";
type Panel = "item" | "record" | "bill" | "import" | "sync" | "expense" | null;
type RecentRange = "today" | "week" | "month" | "previous";

type StockItem = {
  id: string;
  name: string;
  amount: number;
  expires?: string;
  category: ItemCategory;
  spec?: string;
  source?: string;
  useCount: number;
  totalUses?: number;
  unit?: string;
  exhausted?: boolean;
  status: ItemStatus;
  createdAt: string;
  finishedAt?: string;
};

type FoodKind="外卖"|"堂食"|"饮品"|"零食"|"其他";
type UseRecord = { id: string; title: string; meal?:Meal; photo?:string; expense?:{amount:number;category:string;foodKind?:FoodKind}; quantities?: Record<string, number>; itemIds: string[]; date: string };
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
type ImportCandidate = { id: string; expires?:string; name: string; amount: string; spec: string; quantity: string; totalUses: string; unit?: string; category: ItemCategory };
type SyncSession = { code: string; accountId: string; authToken: string; encryptionKey: string };
type SyncStatus = "offline" | "connecting" | "synced" | "saving" | "error";

const STORAGE_KEY = "tantan-inventory-v2";
const SYNC_SESSION_KEY = "jixu-supabase-session-v1";
const SYNC_API_URL = "https://ffjldnaenvfojvzjtfej.supabase.co/rest/v1/rpc/jixu_sync";
const initialData: SavedData = {items:[], records:[], bills:[]};

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return window.btoa(binary);
}

function bookKey(session:SyncSession|null) {
  return STORAGE_KEY+"-book-"+(session?.accountId ?? "guest");
}

function migrateBook(storage:Storage, session:SyncSession|null) {
  const legacy=storage.getItem(STORAGE_KEY);
  if(!legacy || storage.getItem(STORAGE_KEY+"-migrated")) return;
  // A detached legacy copy may belong to a previous login. Keep it out of guest mode.
  const detached=!session && Object.keys(storage).some(k=>k.startsWith(SYNC_SESSION_KEY+"-base-") || k.startsWith("tantan-sync-session-v1"));
  if(!detached && !storage.getItem(bookKey(session))) storage.setItem(bookKey(session),legacy);
  storage.setItem(STORAGE_KEY+"-migrated",detached?"unassigned":bookKey(session));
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

function units(record: UseRecord, id: string) {
  return record.quantities?.[id] ?? 1;
}

function recount(book: SavedData): SavedData {
  const counts = new Map<string, number>();
  for (const record of book.records) for (const id of record.itemIds) {
    const n = units(record,id);
    if (!Number.isSafeInteger(n) || n < 1 || !book.items.some(item => item.id === id)) throw new Error("记录与库存不一致，请核对两台设备");
    counts.set(id, (counts.get(id) ?? 0) + n);
  }
  const items = book.items.map((item): StockItem => {
    const useCount = counts.get(item.id) ?? 0;
    if (item.totalUses && useCount > item.totalUses) throw new Error(item.name + " 超出剩余数量，请核对记录");
    if (item.totalUses && useCount === item.totalUses)
      return {...item,useCount,status:"finished",exhausted:true};
    if (item.exhausted || !useCount && item.status === "finished" && item.useCount > 0)
      return {...item,useCount,status:"active",exhausted:false,finishedAt:undefined};
    return {...item,useCount};
  });
  return {...book,items};
}

function same(a: unknown,b: unknown) { return JSON.stringify(a) === JSON.stringify(b); }

function mergeRows<T extends {id:string}>(local:T[],remote:T[],base:T[] = [],prefer?:"local"|"cloud") {
  const rows:T[] = [];
  for (const id of new Set([...local,...remote].map(r=>r.id))) {
    const a = local.find(r=>r.id===id), b = remote.find(r=>r.id===id), old = base.find(r=>r.id===id);
    const conflict=!same(a,b) && !same(a,old) && !same(b,old);
    if (conflict && !prefer) throw new Error("两台设备修改了同一条记录，已暂停合并，请先导出备份");
    const row = conflict ? (prefer==="local" ? a : b) : same(a,old) ? b : a;
    if (row) rows.push(row);
  }
  return rows;
}

function mergeSavedData(a: SavedData,b: SavedData,base?: SavedData,prefer?:"local"|"cloud") {
  const strip = (item:StockItem):StockItem => ({...item,useCount:0,status:item.exhausted?"active":item.status,exhausted:undefined});
  const records = mergeRows(a.records,b.records,base?.records,prefer);
  const items = mergeRows(a.items.map(strip),b.items.map(strip),base?.items.map(strip),prefer);
  return recount({items,records,bills:mergeRows(a.bills,b.bills,base?.bills,prefer)});
}

// Allocate differences of rounded cumulative amounts so the final cent balances.
function portion(amount:number,total:number,start:number,count=1) {
  const cents = Math.round(amount*100);
  return (Math.round(cents*(start+count)/total)-Math.round(cents*start/total))/100;
}

function recordCosts(book:SavedData) {
  const used = new Map<string,number>();
  const costs = new Map<string,{amount:number;pending:number;estimate:number;parts:Record<string,number>}>();
  for (const r of [...book.records].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)||a.id.localeCompare(b.id))) {
    let amount=r.expense?.amount ?? 0, pending=0;
    let estimate=0;
    const parts:Record<string,number>={};
    for (const id of r.itemIds) {
      const item=book.items.find(i=>i.id===id);
      if (!item) continue;
      const total=item.totalUses || (item.status==="finished" ? item.useCount : 0);
      const start=used.get(id) ?? 0, count=units(r,id);
      const value=portion(item.amount,total || Math.max(item.useCount,count),start,count);
      parts[id]=value;
      if(total) amount+=value;
      else {pending++;estimate+=value;}
      used.set(id,start+count);
    }
    costs.set(r.id,{amount,pending,estimate,parts});
  }
  return costs;
}

function billCost(bill:UtilityBill,day:string) {
  if (!billCoversDate(bill,day)) return 0;
  return portion(billAllocatedTotal(bill) ?? 0,inclusiveDays(billStart(bill),billEnd(bill)),inclusiveDays(billStart(bill),day)-1);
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


function expiryLabel(date:string,day:string){
  const days=(Date.parse(date)-Date.parse(day))/86400000;
  if(days<0)return "已过期 "+(-days)+" 天";
  if(days===0)return "今天到期";
  if(days===1)return "明天到期";
  if(days<=7)return "还剩 "+days+" 天";
  return date.slice(0,4)===day.slice(0,4)?date.slice(5).replace("-","月")+"日到期":date+" 到期";
}

async function compressMeal(file:File){
  const image=new Image(),url=URL.createObjectURL(file);
  try {
    image.src=url;await image.decode();
    const canvas=document.createElement("canvas");
    for(const size of [640,480,360,280,200,150]){
      const scale=Math.min(1,size/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      const context=canvas.getContext("2d")!;
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const encoded=canvas.toDataURL("image/webp",0.68);
      if(encoded.length<=18000)return encoded;
    }
    throw Error();
  }finally{URL.revokeObjectURL(url);}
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

function itemShare(item: StockItem) {
  if (item.totalUses && item.totalUses > 0) return item.amount / item.totalUses;
  if (item.status === "finished" && item.useCount > 0) return item.amount / item.useCount;
  return 0;
}

function shelfSpec(spec = "") {
  return spec.split("·").map(part => part
    .replace(/\d+(?:\.\d+)?\s*(?:千克|公斤|毫克|克|斤|两|磅|(?:kg|mg|g|lbs?|oz)(?![a-z]))/gi, "")
    .replace(/^[\s×*/xX]+|[\s×*/xX]+$/g, "")
  ).filter(Boolean).join(" · ");
}

function canRecordUse(item: StockItem) {
  return item.status==="active" && (!item.totalUses || item.useCount < item.totalUses);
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
          amount: paidMatch[1].includes(".") ? paidMatch[1] : "",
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

type Snapshot={time:number;label:string;book:SavedData;deleted?:{kind:"items"|"records"|"bills";id:string}};
function recover(book:SavedData,entry:Snapshot) {
  if(!entry.deleted) return recount(entry.book);
  const {kind,id}=entry.deleted;
  if(book[kind].some(x=>x.id===id)) throw Error("这项内容已存在");
  const before=entry.book;
  if(kind==="bills") return {...book,bills:[...book.bills,...before.bills.filter(x=>x.id===id)]};
  if(kind==="records") return recount({...book,records:[...book.records,...before.records.filter(x=>x.id===id)]});
  const item=before.items.find(i=>i.id===id)!;
  const records=[...book.records];
  for(const r of before.records.filter(r=>r.itemIds.includes(id))){
    const index=records.findIndex(x=>x.id===r.id);
    if(index<0) records.push({...r,itemIds:[id],quantities:{[id]:units(r,id)}});
    else {
      const now=records[index];
      records[index]={...now,itemIds:[...now.itemIds,id],quantities:{...now.quantities,[id]:units(r,id)}};
    }
  }
  return recount({...book,items:[item,...book.items],records});
}

const mealTypes:Meal[]=["早餐","午餐","晚餐","加餐"];
const foodKinds:FoodKind[]=["外卖","堂食","饮品","零食","其他"];
function isDining(kind?:FoodKind){return kind==="外卖"||kind==="堂食";}
function expenseLabel(e:NonNullable<UseRecord["expense"]>){
  return e.category==="餐饮"&&e.foodKind ? (e.foodKind==="其他"?"其他餐饮":e.foodKind) : e.category;
}
function suggestMeal(date:string):Meal{
  const h=new Date(date).getHours();
  if(h>=5&&h<11)return "早餐";
  if(h>=11&&h<15)return "午餐";
  if(h>=17&&h<21)return "晚餐";
  return "加餐";
}
function mealOf(r:UseRecord):Meal|undefined{
  if(r.meal)return r.meal;
  const labels=(r.title||"").match(/早[饭餐]|午[饭餐]|晚[饭餐]|加餐|夜宵/g);
  if(labels?.length!==1)return;
  return ({早:"早餐",午:"午餐",晚:"晚餐"} as Record<string,Meal>)[labels[0][0]]||"加餐";
}
type MealLine={record:UseRecord;name:string;cents:number;estimated:boolean};
function mealStats(book:SavedData,costs:ReturnType<typeof recordCosts>,month:string,day:string,filter:string){
  const make=()=>({cents:0,count:0,estimated:false,days:new Map<string,{cents:number;groups:Map<Meal,MealLine[]>}>()});
  const totals={"自己做饭":make(),"外卖外食":make()};
  const unknown:MealLine[]=[];
  const items=new Map(book.items.map(i=>[i.id,i]));
  for(const r of book.records){
    const key=dateKey(r.date);
    if(!key.startsWith(month+"-")||key>day)continue;
    const food=r.itemIds.map(id=>items.get(id)).filter((i):i is StockItem=>i?.category==="食材");
    if(r.expense?r.expense.category!=="餐饮":!food.length)continue;
    if(r.expense?.foodKind&&!isDining(r.expense.foodKind))continue;
    const meal=mealOf(r);
    if(meal==="不计入")continue;
    const parts=costs.get(r.id)!.parts;
    const cents=r.expense?Math.round(r.expense.amount*100):food.reduce((sum,i)=>sum+Math.round(parts[i.id]*100),0);
    const line={record:r,cents,name:r.expense?[expenseLabel(r.expense),r.title].filter(Boolean).join(" · "):food.map(i=>i.name).join("、"),
      estimated:food.some(i=>!i.totalUses&&i.status==="active")};
    if(!meal||(r.expense&&!r.expense.foodKind)){unknown.push(line);continue;}
    if(filter!=="全部"&&meal!==filter)continue;
    const side=r.expense?totals.外卖外食:totals.自己做饭;
    const daily=side.days.get(key)??{cents:0,groups:new Map<Meal,MealLine[]>()};
    if(!daily.groups.has(meal)){daily.groups.set(meal,[]);side.count++;}
    daily.groups.get(meal)!.push(line);
    daily.cents+=cents;
    side.days.set(key,daily);
    side.cents+=cents;
    side.estimated ||= line.estimated;
  }
  const home=totals.自己做饭,out=totals.外卖外食;
  const gap=home.count&&out.count?(out.cents/out.count-home.cents/home.count)/100:null;
  return {totals,gap,unknown};
}

function monthStats(book:SavedData,costs:ReturnType<typeof recordCosts>,month:Date,day:string,limit=31){
  const prefix=monthKey(month);
  const days=Math.min(limit,new Date(month.getFullYear(),month.getMonth()+1,0).getDate(),prefix===day.slice(0,7)?Number(day.slice(-2)):prefix>day.slice(0,7)?0:31);
  const end=prefix+"-"+String(days).padStart(2,"0");
  const includes=(s:string)=>dateKey(s).startsWith(prefix)&&dateKey(s)<=end;
  const categories:Record<string,number>={食材:0,日用:0,其他:0,居家:0};
  let paid=0,estimate=0;
  for(const i of book.items) if(includes(i.createdAt)) paid+=i.amount;
  for(const r of book.records) if(includes(r.date)){
    const cost=costs.get(r.id)!;
    if(r.expense){
      paid+=r.expense.amount;
      const group=r.expense.category;
      categories[group]=(categories[group]??0)+r.expense.amount;
      continue;
    }
    estimate+=cost.estimate;
    for(const id of r.itemIds){
      const item=book.items.find(i=>i.id===id);
      if(item) categories[item.category]+=cost.parts[id]||0;
    }
  }
  for(const b of book.bills){
    if(includes(b.date)) paid+=b.amount;
    for(let i=1;i<=days;i++) categories.居家+=billCost(b,prefix+"-"+String(i).padStart(2,"0"));
  }
  const total=Object.values(categories).reduce((x,y)=>x+y,0);
  return {paid,total,estimate,days,categories};
}

function conflictLabels(local:SavedData,cloud:SavedData,base?:SavedData){
  const lines:string[]=[];
  for(const kind of ["items","records","bills"] as const){
    const describe=(book:SavedData,id:string)=>{
      const row=book[kind].find(x=>x.id===id);
      if(!row)return "已删除";
      if("expense" in row && row.expense)return [row.date,row.title,row.expense.category,money(row.expense.amount)].join(" · ");
      if("itemIds" in row)return [row.date,row.title,...row.itemIds.map(k=>(book.items.find(x=>x.id===k)?.name||"物品")+" × "+units(row,k))].join(" · ");
      if("createdAt" in row)return [row.name,money(row.amount),row.category,row.createdAt,row.totalUses||"不限",row.unit,row.status==="active"?"在用":"已用完"].join(" · ");
      return [row.name,money(row.amount),row.date,row.startDate,row.endDate,row.remainingBalance,row.balanceDate].filter(x=>x!=null).join(" · ");
    };
    for(const id of new Set([...local[kind],...cloud[kind]].map(x=>x.id))){
      const a=describe(local,id),b=describe(cloud,id),old=base&&describe(base,id);
      if(a!==b && a!==old && b!==old) lines.push("本机 "+a+"\n云端 "+b);
    }
  }
  return lines.join("\n\n");
}


export default function Home() {
  const [data, replaceData] = useState<SavedData>(initialData);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("today");
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>("records");
  const [dining,setDining]=useState<Dining>("自己做饭");
  const [mealFilter,filterMeal]=useState("全部");
  const [meal,setMeal]=useState<Meal|null>(null);
  const swipe=useRef<{x:number;y:number}|null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const stage = useRef<HTMLElement>(null);
  useEffect(()=>{
    if(view!=="items")return;
    const dismiss=(event:Event)=>{
      const menu=stage.current?.querySelector<HTMLDetailsElement>("details.more-menu[open]");
      if(menu && event.target instanceof Node && !menu.contains(event.target)) menu.open=false;
    };
    document.addEventListener("pointerdown",dismiss,true);
    document.addEventListener("focusin",dismiss,true);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss,true);
      document.removeEventListener("focusin",dismiss,true);
    };
  },[view]);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(()=>{ stage.current?.scrollTo(0,0); },[view]);
  useEffect(()=>{
    const viewport=window.visualViewport;
    if(!panel || !viewport) return;
    const resize=()=>{
      const el=sheet.current;
      if(!el || viewport.scale!==1) return;
      el.style.setProperty("--visible-height",viewport.height+"px");
      el.style.setProperty("--visible-top",viewport.offsetTop+"px");
      if(el.contains(document.activeElement) && document.activeElement?.matches("input,textarea,select"))
        document.activeElement.scrollIntoView({block:"nearest"});
    };
    resize();
    viewport.addEventListener("resize",resize);
    viewport.addEventListener("scroll",resize);
    return ()=>{
      viewport.removeEventListener("resize",resize);
      viewport.removeEventListener("scroll",resize);
    };
  },[panel]);

  const [unit,setUnit] = useState("次");
  const [amounts,setAmounts] = useState<Record<string,number>>({});
  const [draft,setDraft] = useState<Record<string,number>>({});
  const [day,setDay] = useState(today);
  useEffect(()=>{
    const tick=()=>setDay(today());
    const timer=setInterval(tick,30000);
    window.addEventListener("focus",tick);
    return ()=>{clearInterval(timer); window.removeEventListener("focus",tick);};
  },[]);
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
  const [recordKind,setRecordKind]=useState("全部");
  const [expires,setExpires]=useState("");
  const [photo,setPhoto]=useState("");
  const [photoBusy,setPhotoBusy]=useState(false);
  const [viewer,showPhoto]=useState("");
  const photoTask=useRef(0);
  function loadPhoto(value=""){
    photoTask.current++;setPhotoBusy(false);setPhoto(value);
  }
  async function choosePhoto(file?:File){
    if(!file)return;
    const task=++photoTask.current;
    setPhotoBusy(true);
    try{
      const compressed=await compressMeal(file);
      if(task!==photoTask.current)return;
      const used=data.records.reduce((sum,r)=>sum+(r.id===editingRecordId?0:r.photo?.length||0),0);
      if(used+compressed.length>850000)return window.alert("账本照片容量已满，请移除旧照片后重试");
      setPhoto(compressed);
    }catch{if(task===photoTask.current)window.alert("无法读取照片，请换一张图片");}
    finally{if(task===photoTask.current)setPhotoBusy(false);}
  }
  function thumbnail(record:UseRecord){
    return record.photo && <button className="meal-thumb" type="button" aria-label="查看记录照片" onClick={()=>showPhoto(record.photo!)}><img src={record.photo} alt="记录照片"/></button>;
  }
  const photoField=<div className="meal-field">
    {photo && <button type="button" className="meal-thumb" onClick={()=>showPhoto(photo)}><img src={photo} alt="预览照片"/></button>}
    <label><input type="file" accept="image/*" onChange={e=>{void choosePhoto(e.target.files?.[0]);e.target.value="";}}/>
      {photoBusy?"正在压缩…":photo?"更换照片":"＋ 添加照片"}</label>
    {photo && <button type="button" onClick={()=>loadPhoto()}>移除</button>}
  </div>;
  const [expenseAmount,setExpenseAmount]=useState("");
  const [receipt,setReceipt]=useState<File|null>(null);
  const [receiptUrl,showReceipt]=useState("");
  const [readingReceipt,reading]=useState(false);
  const [receiptHint,hint]=useState("");
  useEffect(()=>{
    if(panel!=="expense" || !receipt)return;
    const url=URL.createObjectURL(receipt);
    showReceipt(url);
    let live=true;
    let worker:import("tesseract.js").Worker|undefined;
    const stop=()=>{
      live=false;
      if(worker)void worker.terminate().catch(()=>{});
      worker=undefined;
    };
    const timer=setTimeout(()=>{
      stop();reading(false);hint("识别超时，请核对截图后手动填写");
    },45000);
    async function scan(){
      try{
        const image=new Image();
        image.src=url;
        await image.decode();
        if(!live)return;
        const scale=Math.min(1,1500/image.width,3600/image.height);
        const canvas=document.createElement("canvas");
        canvas.width=Math.round(image.width*scale);
        canvas.height=Math.round(image.height*scale);
        const ctx=canvas.getContext("2d")!;
        ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const {createWorker,PSM}=await import("tesseract.js");
        if(!live)return;
        worker=await createWorker(["chi_sim","eng"],undefined,{errorHandler:()=>{}});
        if(!live)return;
        await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO});
        const result=readExpense((await worker.recognize(canvas)).data.text);
        if(!live)return;
        if(result.amount)setExpenseAmount(result.amount);
        if(result.note)setExpenseNote(old=>old||result.note);
        if(result.time)setRecordDateTime(result.time);
        hint(result.amount?"请核对实付金额和支付时间":"未找到唯一实付金额，请手动填写");
      }catch{
        if(live)hint("识别失败，请手动填写或换一张清晰截图");
      }finally{
        clearTimeout(timer);
        if(live)reading(false);
        stop();
      }
    }
    void scan();
    return ()=>{clearTimeout(timer);stop();URL.revokeObjectURL(url);};
  },[panel,receipt]);
  const [expenseCategory,setExpenseCategory]=useState("餐饮");
  const [foodKind,setFoodKind]=useState<FoodKind>();
  const [expenseNote,setExpenseNote]=useState("");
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
  const [filePassword,setFilePassword]=useState('');
  const [syncCode, setSyncCode] = useState("");
  const [syncPassword, setSyncPassword] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const syncing=useRef(false);
  const syncSessionRef=useRef<SyncSession|null>(null);
  const latest=useRef(data);
  const baselineKey=(session:SyncSession)=>SYNC_SESSION_KEY+"-base-"+session.accountId;

  const [query,search]=useState("");
  const [category,filterBy]=useState("全部");
  const [order,sortBy]=useState("最近添加");
  const [editingItem,editId]=useState<string|null>(null);
  const [spec,setSpec]=useState("");
  const [undo,setUndo]=useState<{before:SavedData;after:SavedData;label:string}|null>(null);
  const [history,setHistory]=useState<Snapshot[]>([]);
  const [warning,warn]=useState("");
  const [lastSync,setLastSync]=useState("");
  const [conflict,setConflict]=useState<{version:number;session:SyncSession;first:boolean;summary:string;original:SavedData}|null>(null);
  const [locked,lock]=useState(false);
  const [pin,setPin]=useState("");
  const [repeatPin,repeat]=useState("");
  const [pinError,pinMsg]=useState("");
  const [hasLock,hasPin]=useState(false);
  const pinKey="jixu-device-pin";
  const scope=bookKey(syncSession);
  function remember(book:SavedData,label:string,deleted?:Snapshot["deleted"],target=scope){
    const key=target+"-history";
    try{
      const old:Snapshot[]=JSON.parse(localStorage.getItem(key)||"[]");
      const list=[{time:Date.now(),label,book,deleted},...old];
      const next=[...list.filter(x=>x.deleted).slice(0,10),...list.filter(x=>!x.deleted).slice(0,10)].sort((x,y)=>y.time-x.time);
      // Leave space for the current book and the next synchronization baseline.
      const limit=Math.max(500000,JSON.stringify(book).length);
      while(next.length>1 && JSON.stringify(next).length>limit)next.pop();
      localStorage.setItem(key,JSON.stringify(next));
      if(target===scope)setHistory(next);
    }catch{warn("本机备份空间不足，请及时导出加密账本");}
  }
  function setData(change:SavedData|((b:SavedData)=>SavedData),label="账本已更新",deleted?:Snapshot["deleted"]){
    const next=typeof change==="function"?change(data):change;
    if(same(next,data))return;
    remember(data,label,deleted);
    setUndo({before:data,after:next,label});
    latest.current=next;
    setBulkSelectedIds(ids=>ids.filter(id=>next.items.some(i=>i.id===id && canRecordUse(i))));
    replaceData(next);
  }
  useEffect(()=>{
    setUndo(null);
    try{
      setLastSync(localStorage.getItem(scope+"-time")||"");
      setHistory(JSON.parse(localStorage.getItem(scope+"-history")||"[]"));
    }catch{warn("无法读取本机历史版本");}
  },[scope]);
  useEffect(()=>{
    if(!undo)return;
    const timer=setTimeout(()=>setUndo(null),6000);
    return ()=>clearTimeout(timer);
  },[undo]);
  function restore(entry:Snapshot){
    if(!window.confirm(entry.deleted?"恢复这项内容并重新分摊？":"用这个版本恢复整份账本？当前版本将备份，修改会参与同步。"))return;
    try{
      setData(recover(data,entry),"已恢复");
      setPanel(null);
    }catch(e){window.alert((e as Error).message);}
  }
  async function pinDigest(value:string,salt:string){
    const enc=new TextEncoder();
    const key=await crypto.subtle.importKey("raw",enc.encode(value),"PBKDF2",false,["deriveBits"]);
    return bytesToBase64(new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:enc.encode(salt),iterations:220000},key,256)));
  }
  async function submitPin(event:FormEvent){
    event.preventDefault();
    const stored=localStorage.getItem(pinKey);
    if(!/^\d{4}$/.test(pin))return pinMsg("请输入 4 位数字");
    if(stored){
      const {salt,digest}=JSON.parse(stored);
      if(await pinDigest(pin,salt)!==digest)return pinMsg("隐私码不正确");
      if(locked)lock(false);
      else {localStorage.removeItem(pinKey);hasPin(false);}
    }else{
      if(locked)return window.location.reload();
      if(pin!==repeatPin)return pinMsg("两次输入不一致");
      const salt=crypto.randomUUID();
      localStorage.setItem(pinKey,JSON.stringify({salt,digest:await pinDigest(pin,salt)}));
      hasPin(true);
    }
    setPin("");repeat("");pinMsg("");
  }
  useEffect(()=>{
    const hide=()=>{
      if(document.hidden && localStorage.getItem(pinKey)){
        lock(true);setPin("");repeat("");pinMsg("");
      }
    };
    document.addEventListener("visibilitychange",hide);
    return ()=>document.removeEventListener("visibilitychange",hide);
  },[]);

  useEffect(()=>{
    try {
      const existing=localStorage.getItem(SYNC_SESSION_KEY);
      const active:SyncSession|null=existing?JSON.parse(existing):null;
      hasPin(!!localStorage.getItem(pinKey));lock(!!localStorage.getItem(pinKey));
      migrateBook(localStorage,active);
      const raw=localStorage.getItem(bookKey(active));
      if(raw) {
        const saved=JSON.parse(raw) as SavedData;
        if(![saved.items,saved.records,saved.bills].every(Array.isArray)) throw Error();
        replaceData(saved);
      }
      syncSessionRef.current=active;
      setSyncSession(active);
      setReady(true);
      const changed=(event:StorageEvent)=>{
        if(event.key===pinKey || event.key===SYNC_SESSION_KEY || event.key===null){
          syncSessionRef.current=null;
          window.location.reload();
        }
      };
      window.addEventListener("storage",changed);
      return ()=>window.removeEventListener("storage",changed);
    } catch {window.alert("本地账本无法读取，已停止自动写入。请勿清除浏览器数据。");}
  },[]);

  useEffect(()=>{
    latest.current=data;
    if(ready) {
      const session=syncSessionRef.current;
      if(session && localStorage.getItem(baselineKey(session))!==JSON.stringify(data)) setSyncStatus("saving");
      try {localStorage.setItem(bookKey(session),JSON.stringify(data));}
      catch {setSyncStatus("error");setSyncMessage("设备存储已满，请立即导出账本");}
    }
  },[data,ready]);

  async function request(session:SyncSession,action:"pull"|"push",payload?:string,baseVersion?:number) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch(SYNC_API_URL,{
        method:"POST",credentials:"omit",signal:controller.signal,
        headers:{"Content-Type":"application/json",apikey:"sb_publishable_DOa2MoDktoT9fVhfj0JsaQ_wLG76rQM"},
        body:JSON.stringify({action,accountId:session.accountId,authToken:session.authToken,payload,baseVersion})
      });
      if(response.status===401 || response.status===403) throw Error("云端接口授权失败，请保留本机账目");
      if(response.status===409) throw Error("云端有新记录，稍后自动重试");
      if(!response.headers.get("content-type")?.includes("application/json")) throw Error("云端访问受限，请换网络或使用加密文件");
      const result=await response.json();
      if(action==="pull" && response.ok && result.exists===false) return null;
      if(result.error==="occupied") throw Error("同步码已使用，请核对密码");
      if(result.error==="conflict") throw Error("另一台设备刚更新了账本，请重新同步");
      if(result.code==="23514") throw Error("账本超过同步限制，请导出加密文件");
      if(!response.ok || !Number.isInteger(result.version)) throw Error("云端暂时不可用");
      return result;
    } finally {clearTimeout(timer);}
  }

  async function synchronize(session:SyncSession,first=false,choice?:"local"|"cloud") {
    if(syncing.current || !ready) return;
    syncing.current=true;
    const original=latest.current;
    const valid=()=>first ? !localStorage.getItem(SYNC_SESSION_KEY) : syncSessionRef.current===session;
    try {
      const key=baselineKey(session);
      const base=JSON.parse(localStorage.getItem(key) || "null") as SavedData|null;
      if(!base || !same(original,base)) setSyncStatus(first?"connecting":"saving");
      const remote=await request(session,"pull");
      if(!valid()) return;
      if(!remote && base) throw Error("找不到原云端账本，已暂停同步");
      if(!remote && !first) throw Error("未找到云端账本，请核对同步码和密码");
      if(!remote && first && !window.confirm("未匹配到已有账本。要用本机数据创建新云端账本吗？如果是连接另一台设备，请取消并核对同步码和密码。")){
        setSyncStatus("offline");
        setSyncMessage("请核对另一台设备的同步码和密码");
        return;
      }
      const cloud=remote ? await decryptSyncData(remote.payload,session) : null;
      if(!valid()) return;
      if(latest.current!==original) throw Error("本机账目已变化，请重新同步");
      const target=bookKey(session);
      const saved=first && cloud ? localStorage.getItem(target) : null;
      const local:SavedData=first && cloud ? (saved ? JSON.parse(saved) : cloud) : original;
      let next:SavedData;
      try{
        if(choice && (remote?.version!==conflict?.version || original!==conflict?.original)) throw Error("账目有更新，请重新核对");
        next=cloud ? (same(local,base) ? cloud : same(cloud,base) || same(local,cloud) ? local : mergeSavedData(local,cloud,base??undefined,choice)) : local;
      }catch(e){
        if(cloud && remote){
          const problem=(e as Error).message;
          if(choice && original===conflict?.original && remote.version===conflict.version){
            throw Error(problem+"。请先修正数量或恢复关联物品，再同步。");
          }
          setConflict({version:remote.version,session,first,original,summary:conflictLabels(local,cloud,base??undefined)||problem});
          throw Error("同步冲突，请选择保留的版本");
        }
        throw e;
      }
      if(choice && cloud) remember(cloud,"解决冲突前的云端版本",undefined,target);
      if(!same(next,cloud)) {
        const encrypted=await encryptSyncData(next,session);
        if(!valid()) return;
        if(latest.current!==original) throw Error("本机账目已变化，请重新同步");
        const result=await request(session,"push",encrypted,remote?.version ?? 0);
        const check=await request(session,"pull");
        if(check?.version!==result.version || check?.payload!==encrypted) throw Error("未确认上传结果，将再次核对");
      }
      if(!valid()) return;
      if(latest.current!==original) {
        if(same(next,local)) localStorage.setItem(key,JSON.stringify(next));
        throw Error("本机账目已变化，请重新同步");
      }
      if(!same(next,local)) remember(local,"同步前",undefined,target);
      localStorage.setItem(target,JSON.stringify(next));
      localStorage.setItem(key,JSON.stringify(next));
      if(first){
        localStorage.setItem(SYNC_SESSION_KEY,JSON.stringify(session));
        if(!cloud) localStorage.removeItem(bookKey(null));
        syncSessionRef.current=session;
        setSyncSession(session);
        setSyncPassword("");
        setPanel(null);
      }
      if(!same(next,original)){
        replaceData(next);
        setBulkSelectedIds(ids=>ids.filter(id=>next.items.some(i=>i.id===id && canRecordUse(i))));
      }
      const stamp=new Date().toLocaleString("zh-CN");
      localStorage.setItem(target+"-time",stamp);
      setLastSync(stamp);
      setConflict(null);
      setSyncStatus("synced");
      setSyncMessage("上次核对 "+new Date().toLocaleTimeString("zh-CN"));
    } catch(error) {
      if(!valid()) return;
      setSyncStatus("error");
      setSyncMessage(error instanceof TypeError || error instanceof DOMException ? "未能连接云端，可切换网络或使用加密文件" : (error as Error).message);
    } finally {syncing.current=false;}
  }

  useEffect(()=>{
    if(!ready || !syncSession || (conflict && conflict.original===data) || locked) return;
    const retry=()=>{if(!document.hidden) void synchronize(syncSession);};
    const timer=setTimeout(retry,650);
    const interval=setInterval(retry,30000);
    window.addEventListener("online",retry);
    document.addEventListener("visibilitychange",retry);
    return ()=>{
      clearTimeout(timer); clearInterval(interval);
      window.removeEventListener("online",retry);
      document.removeEventListener("visibilitychange",retry);
    };
  },[ready,syncSession,data,conflict,locked]);

  async function transfer(file?:File) {
    if(filePassword.length<8) return window.alert("文件密码至少 8 位");
    try {
      const bundle=file?JSON.parse(await file.text()):{code:createSyncCode()};
      const session=await deriveSyncSession(bundle.code,filePassword);
      if(file) {
        const imported=await decryptSyncData(bundle.payload,session);
        const merged=mergeSavedData(latest.current,imported);
        if(!window.confirm("合并后共 "+merged.items.length+" 件物品、"+merged.records.length+" 条使用记录、"+merged.bills.length+" 笔账单。确认合并？")) return;
        localStorage.setItem(bookKey(syncSession)+"-before-import",JSON.stringify(latest.current));
        setData(merged);
        setPanel(null);
      } else {
        bundle.payload=await encryptSyncData(latest.current,session);
        const link=document.createElement("a");
        link.href=URL.createObjectURL(new Blob([JSON.stringify(bundle)],{type:"application/json"}));
        link.download="几许-"+today()+".json";
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }
      setFilePassword("");
    } catch(error) {window.alert(error instanceof DOMException || error instanceof SyntaxError ? "请检查文件和文件密码" : (error as Error).message);}
  }

  const activeItems = useMemo(() => data.items.filter((item) => item.status === "active"), [data.items]);
  const shownItems=useMemo(()=>{
    const used=new Map<string,number>();
    for(const r of data.records)for(const id of r.itemIds)used.set(id,Math.max(used.get(id)||0,Date.parse(r.date)));
    const left=(i:StockItem)=>i.totalUses?1-i.useCount/i.totalUses:2;
    return (category==="已用完"?data.items.filter(i=>i.status==="finished"):activeItems)
      .filter(i=>(["全部","已用完"].includes(category)||i.category===category)&&i.name.toLowerCase().includes(query.trim().toLowerCase()))
      .sort((a,b)=>order==="有效期优先"?(a.expires||"9999-12-31").localeCompare(b.expires||"9999-12-31"):order==="最近使用"?(used.get(b.id)||0)-(used.get(a.id)||0):order==="即将用完"?left(a)-left(b):b.createdAt.localeCompare(a.createdAt));
  },[data,activeItems,category,query,order]);
  const finishedItems = useMemo(() => data.items.filter((item) => item.status === "finished"), [data.items]);
  const recordChoiceItems = useMemo(
    () => editingRecordId
      ? data.items.filter((item) => selectedIds.includes(item.id) || (item.status === "active" && canRecordUse(item)))
      : activeItems.filter(canRecordUse),
    [activeItems, data.items, editingRecordId, selectedIds],
  );

  const recentRecords = useMemo(() => {
    const currentDay = day;
    const currentMonth = monthKey(currentDay);
    const weekDate = dateFromKey(currentDay);
    const weekStart = shiftDate(currentDay, -((weekDate.getDay() + 6) % 7));
    const previousDate = dateFromKey(currentDay);
    previousDate.setDate(1);
    previousDate.setDate(1);
    previousDate.setMonth(previousDate.getMonth() - 1);
    const previousMonth = monthKey(previousDate);

    return [...data.records].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).filter((record) => {
      if(recordKind!=="全部" && (recordKind==="一次支出")!==Boolean(record.expense))return false;
      const recordDate = dateKey(record.date);
      const recordMonth = monthKey(record.date);
      if (recentRange === "today") return recordDate === currentDay;
      if (recentRange === "week") return recordDate >= weekStart && recordDate <= currentDay;
      if (recentRange === "month") return recordMonth === currentMonth;
      return recordMonth === previousMonth;
    });
  }, [data.records, recentRange, recordKind, day]);

  const dailyBills = data.bills.reduce((sum,bill)=>sum+billCost(bill,day),0);
  const costs = useMemo(()=>recordCosts(data),[data]);
  const {totals,gap,unknown}=useMemo(()=>mealStats(data,costs,monthKey(calendarMonth),day,mealFilter),[data,costs,calendarMonth,day,mealFilter]);
  const selectedMeals=totals[dining].days.get(selectedDate);
  const peak=Math.max(1,...Array.from(totals[dining].days.values(),v=>v.cents));
  const mealPicker=<div className="meal-options" role="group" aria-label="餐次">
    {[...mealTypes,"不计入" as const].map(m=><button type="button" key={m} aria-pressed={(meal??suggestMeal(recordDateTime))===m} onClick={()=>setMeal(m)}>{m}</button>)}
  </div>;
  const monthly=useMemo(()=>monthStats(data,costs,calendarMonth,day),[data,costs,calendarMonth,day]);
  const previous=useMemo(()=>monthStats(data,costs,new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()-1,1),day,monthKey(calendarMonth)===monthKey(day)?monthly.days:31),[data,costs,calendarMonth,day,monthly]);
  const calendarTotals = useMemo(() => {
    const totals: Record<string, { estimate:number; allocated: number; paid: number; pending: number }> = {};
    const ensure = (key: string) => totals[key] ?? (totals[key] = { estimate:0, allocated: 0, paid: 0, pending: 0 });

    data.items.forEach((item) => { ensure(dateKey(item.createdAt)).paid += item.amount; });

    data.records.forEach((record) => {
      const day = ensure(dateKey(record.date));
      const cost=costs.get(record.id)!;
      day.allocated+=cost.amount+cost.estimate;
      if(record.expense) day.paid+=record.expense.amount;
      day.estimate+=cost.estimate;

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
        const key=shiftDate(start,index);
        ensure(key).allocated += billCost(bill,key);
      }
    });

    return totals;
  }, [data,costs]);
  const current=calendarTotals[day] ?? {estimate:0,allocated:0,paid:0,pending:0};
  const monthDays=Object.entries(calendarTotals).filter(([key])=>key.startsWith(day.slice(0,7)) && key<=day);
  const monthCost=monthDays.reduce((sum,[,row])=>sum+row.allocated,0);
  const monthPending=monthDays.reduce((sum,[,row])=>sum+row.pending,0);
  const monthEstimate=monthDays.reduce((sum,[,row])=>sum+row.estimate,0);

  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const leading = (first.getDay() + 6) % 7;
    const days = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
    return [...Array.from({ length: leading }, () => null), ...Array.from({ length: days }, (_, index) => dateKey(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), index + 1)))];
  }, [calendarMonth]);

  const selectedTotals = calendarTotals[selectedDate] ?? { estimate:0, allocated: 0, paid: 0, pending: 0 };
  const selectedRecords = data.records.filter((record) => dateKey(record.date) === selectedDate);
  const selectedExpenses=selectedRecords.filter(r=>r.expense);

  function openExpense(record?:UseRecord){
    setMeal(record?mealOf(record)??null:null);
    loadPhoto(record?.photo);
    setReceipt(null);showReceipt("");hint("");reading(false);
    setEditingRecordId(record?.id??null);
    setExpenseAmount(record?.expense?String(record.expense.amount):"");
    setExpenseCategory(record?.expense?.category??"餐饮");
    setFoodKind(record?.expense?.foodKind);
    setExpenseNote(record?.title??"");
    setRecordDateTime(localDateTimeInputValue(record?new Date(record.date):new Date()));
    setPanel("expense");
  }

  function saveExpense(event:FormEvent){
    event.preventDefault();
    if(readingReceipt || photoBusy)return;
    const amount=Number(expenseAmount);
    const date=new Date(recordDateTime);
    if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(date.getTime()))return;
    if(editingRecordId&&!data.records.some(r=>r.id===editingRecordId&&r.expense))
      return window.alert("支出已变更，请重新打开");
    const kind=expenseCategory==="餐饮"?foodKind:undefined;
    if(expenseCategory==="餐饮"&&!kind)return window.alert("请选择餐饮类型");
    const record:UseRecord={id:editingRecordId??crypto.randomUUID(),date:date.toISOString(),
      meal:isDining(kind)?meal??suggestMeal(recordDateTime):undefined,
      photo:photo||undefined,title:expenseNote.trim(),itemIds:[],expense:{category:expenseCategory,amount,foodKind:kind}};
    setData({...data,records:[record,...data.records.filter(r=>r.id!==record.id)]},editingRecordId?"已修改支出":"已记支出 "+money(amount));
    setRecordKind("全部");
    setPanel(null);setEditingRecordId(null);
    if(view==="ledger" || dateKey(date)!==today()){
      setCalendarMonth(new Date(date.getFullYear(),date.getMonth(),1));
      setSelectedDate(dateKey(date));
      if(view!=="ledger"||ledgerTab!=="meals")setLedgerTab("records");
      else setDining("外卖外食");
      navigate("ledger");
    }else setRecentRange("today");
  }
  const selectedPurchases = data.items.filter((item) => dateKey(item.createdAt) === selectedDate);
  const selectedBills = data.bills.filter((bill) => dateKey(bill.date) === selectedDate);

  function openPanel(nextPanel: Exclude<Panel, null>) {
    if(nextPanel==="item")fillItem();
    if(nextPanel==="sync"){setPin("");repeat("");pinMsg("");}
    if (nextPanel === "record") {
      setMeal(null);
      setDraft({});
      loadPhoto();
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
      setSyncCode(syncSession?.code ?? (syncCode || createSyncCode()));
      setSyncPassword("");
      setFilePassword('');
      if(!syncSession) setSyncMessage("同一组同步码和密码可在其他设备登录");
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
      await synchronize(session,true);
    } catch (error) {
      setSyncStatus("error");
      const isPasswordError = error instanceof Error && error.message.includes("decrypt");
      setSyncMessage(isPasswordError ? "密码不正确，请重新输入" : "手机暂时未连接到云端，请稍后重试");
    }
  }

  function disconnectSync() {
    if (!window.confirm("退出后会隐藏这份账本。请先保存同步码，再用原同步码和密码重新打开。")) return;
    window.localStorage.removeItem(SYNC_SESSION_KEY);
    syncSessionRef.current = null;

    window.location.reload();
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
      const { createWorker,PSM } = await import("tesseract.js");
      const worker = await createWorker(["chi_sim", "eng"], undefined, {
        logger: (message) => {
          if (typeof message.progress === "number") setImportProgress(message.progress);
        },
      });
      try {
        const photo=new Image();
        const url=URL.createObjectURL(file);
        try { photo.src=url; await photo.decode(); } finally { URL.revokeObjectURL(url); }
        const canvas=document.createElement("canvas");
        canvas.width=photo.naturalWidth;
        canvas.height=photo.naturalHeight;
        const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
        ctx.drawImage(photo,0,0);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        const regions=orderRegions(pixels,canvas.width,canvas.height);
        const parsed:ImportCandidate[]=[];
        for(const region of regions){
          setImportMessage(`正在识别第 ${parsed.length+1} / ${regions.length} 件商品`);
          const fields:string[]=[];
          for(const field of ["title","price"] as const){
            const {left,top,width,height}=region[field];
            const crop=document.createElement("canvas");
            crop.width=width;
            crop.height=height;
            const context=crop.getContext("2d")!;
            const image=ctx.getImageData(left,top,width,height);
            const d=image.data;
            for(let i=0;i<d.length;i+=4){
              d[i]=d[i+1]=d[i+2]=(.299*d[i]+.587*d[i+1]+.114*d[i+2])<160?0:255;
            }
            context.putImageData(image,0,0);
            await worker.setParameters({tessedit_pageseg_mode:field==="price"?PSM.SINGLE_LINE:PSM.SINGLE_BLOCK,tessedit_char_whitelist:field==="price"?"0123456789.":""});
            fields.push((await worker.recognize(crop)).data.text);
          }
          parsed.push({...readProduct(region,fields[0],fields[1]),id:crypto.randomUUID()});
        }
        if(!parsed.some(item=>item.amount)){
          await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO,tessedit_char_whitelist:""});
          const fallback=parseOrderScreenshot((await worker.recognize(file)).data.text);
          if(fallback.length>=parsed.length) parsed.splice(0,parsed.length,...fallback);
        }
        if (parsed.length === 0) {
          setImportStatus("error");
          setImportMessage("暂时没有识别到商品，请换一张更清晰、包含“实付”金额的订单截图");
          return;
        }
        setImportDrafts(parsed.map(row=>({...row,name:knownName(row,data.items)})));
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
    if (!validDrafts.length || validDrafts.length!==importDrafts.length) return window.alert("请补全商品名称和实付金额");
    const duplicates=validDrafts.filter(row=>data.items.some(item=>item.amount===Number(row.amount) &&
      [item.name,row.name].every(Boolean) && (item.name.includes(row.name)||row.name.includes(item.name)||item.spec?.startsWith(row.spec || "—"))));
    if(duplicates.length && !window.confirm(`账本里已有 ${duplicates.length} 件相似商品，确认这是另一笔订单并继续添加？`)) return;
    const timestamp = Date.now();
    const importedItems: StockItem[] = validDrafts.map((item, index) => ({
      id: `item-${timestamp}-${index}`,
      name: item.name.trim(),
      amount: Number(item.amount),
      category: item.category,
      spec: [item.spec.trim(), Number(item.quantity) > 1 ? `${item.quantity} 件` : ""].filter(Boolean).join(" · "),
      source: "订单截图",
      unit:item.unit,
      useCount: 0,
      totalUses: Number(item.totalUses) > 0 ? Math.max(1, Math.round(Number(item.totalUses))) : undefined,
      status: "active",
      createdAt: importDate,
      expires: item.expires||undefined,
    }));
    setData((current) => ({ ...current, items: [...importedItems, ...current.items] }),"已导入订单");
    filterBy("全部");search("");
    setPanel(null);
    setView("items");
  }

  function editRecord(record: UseRecord) {
    if(record.expense)return openExpense(record);
    setMeal(mealOf(record)??null);
    loadPhoto(record.photo);
    const recordDate = new Date(record.date);
    setDraft(record.quantities ?? {});
    setEditingRecordId(record.id);
    setSelectedIds(record.itemIds.filter((id) => data.items.some((item) => item.id === id)));
    setFinishIds([]);
    setRecordTitle(record.title);
    setRecordDateTime(Number.isNaN(recordDate.getTime()) ? localDateTimeInputValue() : localDateTimeInputValue(recordDate));
    setPanel("record");
  }

  function fillItem(item?:StockItem){
    editId(item?.id??null);
    setItemName(item?.name??"");setSpec(item?.spec??"");
    setExpires(item?.expires||"");
    setItemAmount(item?String(item.amount):"");setItemCategory(item?.category??"食材");
    setItemDate(item?dateKey(item.createdAt):today());setItemUsePlan(item?.totalUses?"known":"unknown");
    setItemTotalUses(item?.totalUses?String(item.totalUses):"");setUnit(item?.unit||"次");
    setPanel("item");
  }
  function reopen(item:StockItem){
    if(item.totalUses && item.useCount>=item.totalUses){
      fillItem(item);
      window.alert("请调高总数量，或切换为不确定次数后保存。");
      return;
    }
    setData({...data,items:data.items.map(i=>i.id===item.id?{...i,status:"active",finishedAt:undefined,exhausted:false}:i)},"已恢复使用");
    filterBy("全部");setView("items");
  }
  function removeUsage(id:string){
    const r=data.records.find(x=>x.id===id);
    if(!r || !window.confirm(r.expense?"删除这笔支出？":"删除这次使用并重新计算分摊？"))return;
    const names=r.expense?(r.title||r.expense.category):r.itemIds.map(k=>itemById(k)?.name).join("、");
    setData(recount({...data,records:data.records.filter(x=>x.id!==id)}),"删除记录 · "+names,{kind:"records",id});
    setEditingRecordId(null);setPanel(null);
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
      unit:totalUses ? unit : undefined,
      status: "active",
      createdAt: itemDate,
      expires:expires||undefined,
    };
    const old=data.items.find(i=>i.id===editingItem);
    if(editingItem && !old)return window.alert("物品已经变更，请重新打开");
    if(old && !totalUses && old.totalUses && data.records.some(r=>r.itemIds.includes(old.id)&&units(r,old.id)>1))
      return window.alert("已有多份使用记录，请保留按数量分摊并增加总数");
    if(old && totalUses && totalUses<old.useCount)return window.alert("总数量不能小于已用数量");
    next.spec=spec.trim();
    if(old){
      const updated={...next,id:old.id,useCount:old.useCount,source:old.source,
        ...(!old.totalUses && !totalUses && old.status==="finished"?{status:old.status,finishedAt:old.finishedAt}:{})};
      setData(recount({...data,items:data.items.map(i=>i.id===old.id?updated:i)}),"已修改物品");
    }else setData({...data,items:[next,...data.items]},"已添加物品");
    editId(null);filterBy("全部");search("");setAmounts({});
    setUnit('次');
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
    if (photoBusy || selectedIds.length === 0) return;
    const chosenDate = new Date(recordDateTime);
    const recordDate = Number.isNaN(chosenDate.getTime()) ? nowTimestamp() : chosenDate.toISOString();
    if (!writeUsage(selectedIds,recordDate,recordTitle.trim() || "一次使用",draft,editingRecordId,finishIds,photo,meal??suggestMeal(recordDate))) return;
    if(view==="ledger"&&ledgerTab==="meals"){
      setDining("自己做饭");setSelectedDate(dateKey(recordDate));
      setCalendarMonth(new Date(chosenDate.getFullYear(),chosenDate.getMonth(),1));
    }
    setPanel(null);
    setEditingRecordId(null);
    if (!editingRecordId) setView("today");
  }

  function writeUsage(ids:string[],date:string,title:string,values:Record<string,number>,edit:string|null=null,finish:string[]=[],picture="",slot=suggestMeal(date)) {
    const quantities=Object.fromEntries(ids.map(id=>[id,values[id] ?? 1]));
    const record={id:edit ?? crypto.randomUUID(),title,photo:picture||undefined,date,itemIds:ids,quantities,
      meal:ids.some(id=>itemById(id)?.category==="食材")?slot:undefined};
    try {
      const next=recount({...data,records:[record,...data.records.filter(r=>r.id!==edit)]});
      for(const item of next.items) if(finish.includes(item.id) && !item.totalUses) {
        item.status="finished";
        item.finishedAt=date;
      }
      setData(next,edit?"已修改记录":"已记录使用");
      setRecordKind("全部");
      setAmounts(prev=>Object.fromEntries(Object.entries(prev).filter(([id])=>!ids.includes(id))));
      return true;
    } catch(error) {window.alert((error as Error).message);return false;}
  }

  function picker(item:StockItem,form=false) {
    if(!item.totalUses) return null;
    const old=form ? data.records.find(r=>r.id===editingRecordId && r.itemIds.includes(item.id)) : undefined;
    const max=item.totalUses-item.useCount+(old?units(old,item.id):0);
    const value=(form?draft:amounts)[item.id] ?? 1;
    const update=(n:number)=>(form?setDraft:setAmounts)(prev=>({...prev,[item.id]:Math.max(1,Math.min(max,Math.floor(n)))}));
    return <div className="quantity-picker">
      <button type="button" disabled={value<=1} aria-label={"减少"+item.name} onClick={()=>update(value-1)}>−</button>
      <input type="number" min="1" max={max} inputMode="numeric" aria-label={item.name+"本次数量"} value={value || ""} onFocus={e=>e.target.select()} onBlur={()=>update(value)} onChange={e=>e.target.value===""?(form?setDraft:setAmounts)(p=>({...p,[item.id]:0})):update(Number(e.target.value))}/>
      <span>{item.unit || "次"}</span>
      <button type="button" disabled={value>=max} aria-label={"增加"+item.name} onClick={()=>update(value+1)}>＋</button>
    </div>;
  }

  function quickUse(id:string) {
    if(writeUsage([id],nowTimestamp(),"快速记录",amounts)) setBulkSelectedIds(prev=>prev.filter(x=>x!==id));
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
    if(writeUsage(chosenIds,recordDate,"批量使用",amounts)) setBulkSelectedIds([]);
  }

  function finishItem(id:string) {
    const item=data.items.find(i=>i.id===id);
    if(!item) return;
    if(item.totalUses) {
      const left=item.totalUses-item.useCount;
      if(left && window.confirm("将剩余 "+left+(item.unit||"次")+" 全部记入今天并结算？")) writeUsage([id],nowTimestamp(),"用完结算",{[id]:left});
      return;
    }
    if(!item.useCount){
      if(window.confirm("还没有使用记录，记为今天使用一次并结算？")) writeUsage([id],nowTimestamp(),"用完结算",{},null,[id]);
      return;
    }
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
    const answer = window.prompt("填写总数量，留空改为按实际使用次数分摊。", item.totalUses ? String(item.totalUses) : "");
    if (answer === null) return;
    if (!answer.trim()) {
      if(data.records.some(r=>r.itemIds.includes(id)&&units(r,id)>1)) return window.alert("已有多份使用记录，请保留数量分摊");
      setData({...data,items:data.items.map(i=>i.id===id?{...i,totalUses:undefined,unit:undefined}:i)});
      return;
    }
    const nextTotal = Math.round(Number(answer));
    if (!Number.isFinite(nextTotal) || nextTotal < 1) return;
    if(nextTotal<item.useCount) return window.alert("总数量不能低于已用数量");
    const label=window.prompt("计量单位，例如 个、克、次",item.unit||"次");
    if(!label?.trim()) return;
    setData(recount({...data,items:data.items.map(i=>i.id===id?{...i,totalUses:nextTotal,unit:label.trim().slice(0,5)}:i)}));
  }

  function deleteItem(id: string) {
    const item = data.items.find((value) => value.id === id);
    if (!item || !window.confirm(`确定删除“${item.name}”吗？相关使用记录也会一起调整。`)) return;
    setData((current) => ({
      ...current,
      items: current.items.filter((value) => value.id !== id),
      records: current.records
        .map((record) => ({ ...record, itemIds: record.itemIds.filter((itemId) => itemId !== id) }))
        .filter((record) => record.expense || record.itemIds.length > 0),
    }),"删除物品 · "+item.name,{kind:"items",id});
    setBulkSelectedIds((current) => current.filter((value) => value !== id));
  }

  function deleteBill(id: string) {
    const bill = data.bills.find((value) => value.id === id);
    if (!bill || !window.confirm(`确定删除“${bill.name}”吗？`)) return;
    setData((current) => ({ ...current, bills: current.bills.filter((value) => value.id !== id) }),"删除账单 · "+bill.name,{kind:"bills",id});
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

  const pinForm=<form className="pin-box" onSubmit={submitPin}>
    <input type="password" aria-label="四位隐私码" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,""))} placeholder={hasLock?"输入四位隐私码":"设置四位隐私码"} required/>
    {!hasLock && <input type="password" aria-label="确认隐私码" inputMode="numeric" autoComplete="off" maxLength={4} value={repeatPin} onChange={e=>repeat(e.target.value.replace(/\D/g,""))} placeholder="再输入一次" required/>}
    {pinError && <small role="alert">{pinError}</small>}
    <button className="submit-button">{locked?"解锁":hasLock?"关闭隐私锁":"开启隐私锁"}</button>
  </form>;
  if(!ready)return <main aria-busy="true">几许</main>;
  if(locked)return <main className="lock-view"><section className="surface-card"><h1>几许</h1>{pinForm}</section></main>;
  return (
    <main className="app-shell">
      <aside className="sidebar">
        <button className="brand" type="button" onClick={() => navigate("today")} aria-label="几许首页">
          <img className="brand-mark" src={new URL("./jixu.svg",import.meta.url).href} alt="" />
          <span><b>几许</b><small>生活账本</small></span>
        </button>

        <nav className="side-nav" aria-label="主要功能">
          <button className={view === "today" ? "active" : ""} type="button" onClick={() => navigate("today")}><span>⌂</span><b>日常</b></button>
          <button className={view === "items" ? "active" : ""} type="button" onClick={() => navigate("items")}><span>□</span><b>置物间</b><em>{activeItems.length}</em></button>
          <button className={view === "ledger" ? "active" : ""} type="button" onClick={() => navigate("ledger")}><span>≡</span><b>生活簿</b></button>
        </nav>

        <div className="side-note">
          <span>今日居家</span>
          <strong>{money(dailyBills)}</strong>
          <small>水电等周期开销 / 天</small>
        </div>
      </aside>

      <section className="app-stage" ref={stage}>
        <header className="app-header">
          <div>
            <p>几许 · 生活账本</p>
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
                <section className="daily-buttons">
                  <button type="button" onClick={()=>openExpense()}><span>＋</span>记支出</button>
                  <button type="button" onClick={() => openPanel("record")}><span>✓</span>记录使用</button>
                </section>
                <div><strong>{activeItems.length}</strong><span>样正在使用</span></div>
              </section>

              <section className="metric-grid" aria-label="记账概况">
                <article><span>今日预估</span><strong>{money(current.allocated)}</strong><small>已确定 {money(current.allocated-current.estimate)}{current.pending?" · 待补账单":""}</small></article>
                <article><span>今日实付</span><strong>{money(current.paid)}</strong><small>{day.slice(5).replace("-"," 月 ")} 日</small></article>
                <article><span>本月花费</span><strong>{money(monthCost)}</strong><small>{monthEstimate?"含预估 "+money(monthEstimate):"已确定"}{monthPending?" · 待补账单":""}</small></article>
              </section>

              <section className="surface-card usage-card">
                <div className="card-heading">
                  <div className="kind-heading"><h3>最近记录</h3>
                    <select aria-label="记录类型" value={recordKind} onChange={e=>setRecordKind(e.target.value)}>
                      {["全部","一次支出","分次使用"].map(k=><option key={k}>{k}</option>)}
                    </select></div>
                  <button type="button" onClick={() => { setLedgerTab("records"); navigate("ledger"); }}>查看全部</button>
                </div>
                <div className="record-filters" aria-label="记录日期范围">
                  <div role="group" aria-label="快捷日期范围">
                    <button className={recentRange === "today" ? "active" : ""} type="button" onClick={() => setRecentRange("today")}>今日</button>
                    <button className={recentRange === "week" ? "active" : ""} type="button" onClick={() => setRecentRange("week")}>本周</button>
                    <button className={recentRange === "month" ? "active" : ""} type="button" onClick={() => setRecentRange("month")}>本月</button>
                    <button className={recentRange === "previous" ? "active" : ""} type="button" onClick={() => setRecentRange("previous")}>上月</button>
                  </div>

                </div>
                <div className="usage-list">
                  {recentRecords.slice(0, 6).map((record) => {
                    const recordItems = record.itemIds.map((id) => itemById(id)).filter((item): item is StockItem => Boolean(item));
                    const {amount,pending,estimate}=costs.get(record.id)!;
                    const usageText=record.expense ? [expenseLabel(record.expense),record.title].filter(Boolean).join(" · ") : recordItems.map(item=>item.totalUses ? item.name+" × "+units(record,item.id)+(item.unit||"次") : item.name+" · 累计 "+item.useCount+" 次").join("、");
                    return (
                      <article key={record.id}>
                        <time><b>{recordDay(record.date)}</b><span>{recordTime(record.date)}</span></time>
                        <div className="record-body">{thumbnail(record)}<div><small className={record.expense?"kind-direct":"kind-share"}>{record.expense?"一次支出":"分次使用"}</small><h4>{usageText}</h4><p>{pending?"预估 "+money(amount+estimate):money(amount)}</p></div>
                        </div>
                        <div className="usage-row-actions"><button type="button" onClick={() => editRecord(record)}>编辑</button></div>
                      </article>
                    );
                  })}
                  {recentRecords.length === 0 && <div className="usage-empty">这个时间段还没有记录</div>}
                </div>
              </section>
            </div>
          )}

          {view === "items" && (
            <div className="items-view">
              <div className="inventory-toolbar">

                <button type="button" onClick={() => openPanel("import")}><span>▣</span> 导入订单截图</button>
                <button type="button" onClick={() => openPanel("item")}><span>＋</span> 添加物品</button>
              </div>
              <div className="shelf-filter">
                <input type="search" value={query} onChange={e=>search(e.target.value)} placeholder="搜索物品" aria-label="搜索物品"/>
                <select aria-label="物品排序" value={order} onChange={e=>sortBy(e.target.value)}>{["最近添加","最近使用","即将用完","有效期优先"].map(x=><option key={x}>{x}</option>)}</select>
                <div>{["全部","食材","日用","其他","已用完"].map(x=><button key={x} aria-pressed={category===x} onClick={()=>filterBy(x)}>{x}</button>)}</div>
              </div>
              <div className="inventory-grid">
                {shownItems.map((item) => (
                  <article className="inventory-card shelf-card" key={item.id}>
                    <div className="shelf-tools">
                    <button className="bulk-check" type="button" aria-label={`选择${item.name}`} aria-pressed={bulkSelectedIds.includes(item.id)} disabled={!canRecordUse(item)} onClick={() => toggleBulkSelected(item.id)}>
                      {bulkSelectedIds.includes(item.id) ? "✓" : ""}
                    </button>
                    <span>{[item.category,shelfSpec(item.spec)].filter(Boolean).join(" · ")}</span>
                      <details className="more-menu" name="shelf-actions">
                        <summary aria-label={`管理：${item.name}`} title="管理">
                          <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                            <circle cx="4" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="16" cy="10" r="1.6" />
                          </svg>
                        </summary>
                        <div onClick={event=>{
                          if(event.target instanceof Element && event.target.closest("button")){
                            const menu=event.currentTarget.closest("details");
                            if(menu)menu.open=false;
                          }
                        }}>
                          {item.source && <small>{item.source}</small>}
                          <button type="button" onClick={()=>fillItem(item)}>编辑物品</button>
                          {item.status==="active" && <><button type="button" onClick={() => changeTotalUses(item.id)}>{item.totalUses ? "修改总次数" : "设置总次数"}</button>
                          <button type="button" onClick={() => finishItem(item.id)}>用完结算</button></>}
                          <button className="delete-action" type="button" onClick={() => deleteItem(item.id)}>删除物品</button>
                        </div>
                      </details>
                    </div>
                    <h3>{item.name}</h3>
                    <strong>{money(item.amount)}</strong>
                    {item.status==="active" && item.expires && <span className={"expiry "+(item.expires<day?"past":item.expires<=shiftDate(day,3)?"soon":"")} title={item.expires}>{expiryLabel(item.expires,day)}</span>}
                    {Boolean(item.totalUses || item.useCount > 0) && <small>{item.totalUses || item.status==="finished" ? "" : "预计 "}{money(item.amount/(item.totalUses || item.useCount))} / {item.unit || "次"}</small>}
                    {item.totalUses && <progress aria-label="剩余比例" value={item.totalUses-item.useCount} max={item.totalUses}/>}
                    <div className="shelf-actions">
                      {item.status==="finished"?<button className="use-button" onClick={()=>reopen(item)}>恢复使用</button>:<>
                      {canRecordUse(item) && picker(item)}
                      <span>{item.totalUses ? `余 ${item.totalUses-item.useCount} / ${item.totalUses} ${item.unit || "次"}` : item.useCount ? `已用 ${item.useCount} 次` : "还未使用"}</span>
                      <button className="use-button" type="button" aria-label={`记录使用：${item.name}`} disabled={!canRecordUse(item)} onClick={() => quickUse(item.id)}>{canRecordUse(item) ? "＋ 使用" : "已用完"}</button></>}
                    </div>
                  </article>
                ))}
                {!shownItems.length && <div className="empty-card"><b>{query?"没有匹配的物品":"这里暂时没有物品"}</b></div>}
              </div>
            </div>
          )}

          {view === "ledger" && (
            <div className="ledger-view">
              {ledgerTab!=="meals" && <><section className="ledger-summary">
                <div><span>{calendarMonth.getMonth()+1} 月实付</span><strong>{money(monthly.paid)}</strong></div>
                <div><span>当月花费</span><strong>{money(monthly.total)}</strong></div>
                <div><span>日均花费</span><strong>{money(monthly.total/(monthly.days||1))}</strong></div>
              </section>
              <details className="monthly-breakdown">
                <summary>已确定 {money(monthly.total-monthly.estimate)} · 预估 {money(monthly.estimate)}　分类与对比</summary>
                <p>{monthKey(calendarMonth)===monthKey(day)?"上月同期":"上月"}花费 {money(previous.total)} · {monthly.total>=previous.total?"增加":"减少"} {money(Math.abs(monthly.total-previous.total))}</p>
                <p>{monthKey(calendarMonth)===monthKey(day)?"上月同期":"上月"}实付 {money(previous.paid)} · 差额 {money(monthly.paid-previous.paid)}</p>
                {Object.entries(monthly.categories).map(([name,n])=><div key={name}>{name}<progress value={n} max={monthly.total||1}/>{money(n)}</div>)}
              </details></>}
              <div className="segmented" role="tablist" aria-label="生活簿分类">
                <button className={ledgerTab === "records" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("records")}>月历</button>
                <button className={ledgerTab==="meals"?"active":""} role="tab" type="button" onClick={()=>setLedgerTab("meals")}>饮食对比</button>
                <button className={ledgerTab === "settled" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("settled")}>已用完</button>
                <button className={ledgerTab === "bills" ? "active" : ""} role="tab" type="button" onClick={() => setLedgerTab("bills")}>居家账单</button>
              </div>

              {ledgerTab==="meals" && <section className="calendar-panel dining" data-out={dining==="外卖外食"}>
                <div className="calendar-head">
                  <button onClick={()=>moveCalendarMonth(-1)} aria-label="上个月">‹</button>
                  <h2>{calendarMonth.getFullYear()}年 {calendarMonth.getMonth()+1}月</h2>
                  <button onClick={()=>moveCalendarMonth(1)} aria-label="下个月">›</button>
                </div>
                <div className="meal-options" aria-label="筛选餐次" role="group">
                  {["全部",...mealTypes].map(m=><button key={m} aria-pressed={mealFilter===m} onClick={()=>filterMeal(m)}>{m}</button>)}
                </div>
                <div className="dining-pair">
                  {(["自己做饭","外卖外食"] as const).map(kind=>{
                    const t=totals[kind];
                    return <button key={kind} aria-pressed={dining===kind} onClick={()=>setDining(kind)}>
                      <b>{kind}</b>
                      <strong>{t.count?money(t.cents/100/t.count):"—"}<small>/ 顿</small></strong>
                      <small>{t.count} 顿 · {t.estimated?"约":""}{money(t.cents/100)}</small>
                    </button>;
                  })}
                </div>
                <div className="meal-gap" aria-live="polite">
                  {gap===null?"两边都有记录后，就能对比每顿花费":Math.abs(gap)<0.005?"两种吃法每顿花费相同":<>
                    <b>自己做饭每顿{gap>0?"少":"多"}花 {money(Math.abs(gap))}</b>
                    <small>这 {totals.自己做饭.count} 顿按外食均价算，预计{gap>0?"多":"少"}花 {money(Math.abs(gap)*totals.自己做饭.count)}</small>
                  </>}
                  {totals.自己做饭.estimated&&<small>自炊费用含未用完食材的预估分摊</small>}
                </div>
                {unknown.length>0&&<details className="meal-pending">
                  <summary>本月有 {unknown.length} 条待确认，暂未计入</summary>
                  {unknown.map(({record,name,cents})=><button key={record.id} onClick={()=>editRecord(record)}>{recordDay(record.date)} · {name} {money(cents/100)} · {record.expense&&!record.expense.foodKind?"选类型":"选餐次"} ›</button>)}
                </details>}
                <div onTouchStart={e=>{const t=e.touches[0];swipe.current={x:t.clientX,y:t.clientY};}}
                  onTouchEnd={e=>{
                    const start=swipe.current,t=e.changedTouches[0];swipe.current=null;
                    if(!start||!t)return;
                    const dx=t.clientX-start.x;
                    if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(t.clientY-start.y)*1.5)setDining(dx<0?"外卖外食":"自己做饭");
                  }}>
                  <div className="calendar-weekdays">{[..."一二三四五六日"].map(w=><span key={w}>{w}</span>)}</div>
                  <div className="calendar-grid" aria-label={dining}>
                    {calendarCells.map((key,index)=>{
                      if(!key)return <i key={index}/>;
                      const daily=totals[dining].days.get(key);
                      return <button key={key} className={key===day?"today":""} aria-pressed={key===selectedDate}
                        aria-label={recordDay(key)+(daily?money(daily.cents/100):"无记录")}
                        style={daily?{background:"rgba(var(--tone),"+(.09+.24*daily.cents/peak)+")"}:undefined}
                        onClick={()=>setSelectedDate(key)}>
                        <b>{Number(key.slice(-2))}</b>
                        {daily&&<span>{daily.cents/100}</span>}
                      </button>;
                    })}
                  </div>
                </div>
                <div className="meal-lines">
                  <b>{recordDay(selectedDate)} · {dining}</b>
                  {!selectedMeals&&<p>当天暂无{mealFilter==="全部"?"":mealFilter}记录</p>}
                  {mealTypes.map(m=>{
                    const lines=selectedMeals?.groups.get(m);
                    return lines&&<div key={m}>
                      <h4>{m} · {money(lines.reduce((s,l)=>s+l.cents,0)/100)}</h4>
                      {lines.map(({record,name,cents,estimated})=><article key={record.id}>
                        {thumbnail(record)}<span>{name}</span><small>{estimated?"约":""}{money(cents/100)}</small>
                        <button onClick={()=>editRecord(record)}>编辑</button>
                      </article>)}
                    </div>;
                  })}
                </div>
              </section>}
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
                        {(["allocated","paid"] as const).map(kind=>{
                          const value=calendarTotals[key]?.[kind] ?? 0;
                          const label=kind==="paid"?"付":"花";
                          return value>0 && <span key={kind} className={"calendar-"+kind} aria-label={label+money(value)}>
                            <span className="full-price">{label} {shortMoney(value)}</span>
                            <span className="mini-price">{String(Number(value.toFixed(2)))}</span>
                          </span>;
                        })}
                        {(calendarTotals[key]?.pending ?? 0) > 0 && <small>{calendarTotals[key].pending}<span className="full-price"> 笔待结算</span><span className="mini-price">待结</span></small>}
                      </button>
                    ) : <i key={`blank-${index}`} />)}
                  </div>

                  <div className="calendar-legend"><span><i />当天花费</span><span><i />实际支付</span></div>

                  <div className="day-detail">
                    <div className="day-detail-head">
                      <div><span>{selectedDate.replaceAll('-', '.')}</span><h3>当日明细</h3></div>
                      <div className="day-totals"><span>{selectedTotals.estimate?"含预估":"花费"}<strong>{money(selectedTotals.allocated)}</strong></span><span>支付<strong>{money(selectedTotals.paid)}</strong></span></div>
                    </div>

                    <div className="day-detail-grid">
                      <div>
                        <h4>当天花费</h4>
                        {selectedRecords.map((record) => {
                          if(record.expense)return <article key={record.id}><div>{thumbnail(record)}<b>{record.title||record.expense.category}</b><small>{recordTime(record.date)} · {expenseLabel(record.expense)}</small></div><div className="usage-row-actions"><strong>{money(record.expense.amount)}</strong><button type="button" onClick={()=>openExpense(record)}>编辑</button></div></article>;
                          const settledParts = record.itemIds.map((id) => itemById(id)).filter((item): item is StockItem => Boolean(item));
                          const cost=costs.get(record.id)!;
                          return <article key={record.id}><div>
                            {thumbnail(record)}
                            <small>{recordTime(record.date)} {["快速记录","批量使用"].includes(record.title)?"":record.title}</small>
                            {settledParts.map(i=><p key={i.id}>{i.name} × {units(record,i.id)}{i.unit||"次"} · {!i.totalUses&&i.status==="active"?"预估 ":""}{money(cost.parts[i.id])}</p>)}
                          </div><div className="usage-row-actions"><strong>{money(cost.amount+cost.estimate)}</strong><button type="button" onClick={()=>editRecord(record)}>编辑</button></div></article>;
                        })}
                        {data.bills.filter((bill) => billCoversDate(bill, selectedDate)).map((bill) => (
                          <article key={`share-${bill.id}`}><div><b>{bill.name}</b><small>{billModeOf(bill) === "postpaid" ? "账期补算" : "余额消耗"} · 第 {Math.round((dateFromKey(selectedDate).getTime() - dateFromKey(billStart(bill)).getTime()) / 86400000) + 1} 天</small></div><strong>{money(billCost(bill,selectedDate))}</strong></article>
                        ))}
                        {data.bills.filter((bill) => billModeOf(bill) === "prepaid" && billDailyShare(bill) === null && dateKey(bill.date) === selectedDate).map((bill) => <article key={`pending-${bill.id}`}><div><b>{bill.name}</b><small>等待更新电费余额</small></div><strong>待结算</strong></article>)}
                        {selectedRecords.length === 0 && data.bills.filter((bill) => billCoversDate(bill, selectedDate) || (billModeOf(bill) === "prepaid" && billDailyShare(bill) === null && dateKey(bill.date) === selectedDate)).length === 0 && <p>当天没有花费记录</p>}
                      </div>

                      <div>
                        <h4>实际支付</h4>
                        {selectedExpenses.map(r=><article key={r.id}><div><b>{r.title||r.expense!.category}</b><small>{recordTime(r.date)} · {r.expense!.category}</small></div><strong>{money(r.expense!.amount)}</strong></article>)}
                        {selectedPurchases.map((item) => <article key={item.id}><div><b>{item.name}</b><small>{item.category}</small></div><strong>{money(item.amount)}</strong></article>)}
                        {selectedBills.map((bill) => <article key={bill.id}><div><b>{bill.name}</b><small>{billModeOf(bill) === "postpaid" ? "账单支付" : "电费充值"}</small></div><strong>{money(bill.amount)}</strong></article>)}
                        {!selectedExpenses.length && selectedPurchases.length === 0 && selectedBills.length === 0 && <p>当天没有实际支付</p>}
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
                      <div><h3>{item.name}</h3><p>{money(item.amount)} ÷ {item.totalUses ?? item.useCount} {item.unit||'次'}</p></div>
                      <div className="settled-side"><strong>{money(itemShare(item))}<small>/{item.unit||'次'}</small></strong><button onClick={()=>reopen(item)}>恢复使用</button><button type="button" onClick={() => deleteItem(item.id)}>删除</button></div>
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
        <button className={view === "ledger" ? "active" : ""} type="button" onClick={() => navigate("ledger")}><span>≡</span><b>生活簿</b></button>
      </nav>
      {!panel && <div className="floating-tools">
        {warning && <button onClick={()=>warn("")}>{warning} ×</button>}
        {undo && undo.after===data && <div role="status"><span>{undo.label}</span><button onClick={()=>{setData(undo.before,"已撤销");setUndo(null);}}>撤销</button></div>}
        {view==="items" && bulkSelectedIds.length>0 && <div><button onClick={()=>setBulkSelectedIds([])}>取消</button><button onClick={submitBulkUse}>提交使用 · {bulkSelectedIds.length} 项</button></div>}
      </div>}
      {panel && (
        <div ref={sheet} className="modal-backdrop" role="presentation" onMouseDown={() => setPanel(null)}>
          <section className="form-panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="form-header">
              <div><p>{panel==="expense"?"日常":panel === "item" ? "收进置物间" : panel === "record" ? (editingRecordId ? "调整已有记录" : "一次选好") : panel === "import" ? "从订单里识别" : panel === "sync" ? "在不同设备继续使用" : editingBillId ? "补充账单信息" : "按实际方式计算"}</p><h2 id="panel-title">{panel==="expense"?(editingRecordId?"编辑支出":"记支出"):panel === "item" ? (editingItem?"编辑物品":"添一件") : panel === "record" ? (editingRecordId ? "编辑记录" : "多选记录") : panel === "import" ? "导入订单截图" : panel === "sync" ? "云端同步" : editingBillId ? "编辑居家账单" : "添一项居家账单"}</h2></div>
              <button type="button" onClick={() => setPanel(null)} aria-label="关闭">×</button>
            </div>

            {panel==="expense" && <form onSubmit={saveExpense}>
              <label className="receipt-upload">
                <input type="file" accept="image/*" onChange={event=>{
                  const file=event.target.files?.[0];event.target.value="";
                  if(!file)return;
                  setReceipt(file);reading(true);hint("正在识别整单实付…");setExpenseAmount("");
                  if(receipt){setExpenseNote("");setRecordDateTime(localDateTimeInputValue());}
                }}/>
                {receiptUrl && <img alt="订单预览" src={receiptUrl}/>}
                <b>{receipt?"更换截图":"＋ 上传订单截图"}</b>
              </label>
              {receipt && <div className="receipt-status"><span role="status">{receiptHint}</span>
                <button type="button" onClick={()=>{setReceipt(null);showReceipt("");reading(false);hint("");}}>{readingReceipt?"取消识别":"移除图片"}</button></div>}
              <label><span>实付金额</span><div className="input-with-unit"><i>¥</i><input disabled={readingReceipt} required type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={expenseAmount} onChange={e=>setExpenseAmount(e.target.value)}/></div></label>
              <div className="expense-types" role="group" aria-label="支出分类">
                {["餐饮","交通","购物","娱乐","医疗","其他"].map(name=><button type="button" key={name} aria-pressed={expenseCategory===name} onClick={()=>setExpenseCategory(name)}>{name}</button>)}
              </div>
              {expenseCategory==="餐饮" && <>
                <div className="meal-options" role="group" aria-label="餐饮类型">
                  {foodKinds.map(kind=><button type="button" key={kind} aria-pressed={foodKind===kind} onClick={()=>setFoodKind(kind)}>{kind}</button>)}
                </div>
                {isDining(foodKind)&&mealPicker}
              </>}
              <label><span>备注（选填）</span><input maxLength={80} value={expenseNote} placeholder="例如：午饭" onChange={e=>setExpenseNote(e.target.value)}/></label>
              {photoField}
              <label><span>支付时间</span><input disabled={readingReceipt} type="datetime-local" required value={recordDateTime} onChange={e=>setRecordDateTime(e.target.value)}/></label>
              <button disabled={readingReceipt || photoBusy} className="submit-button">{editingRecordId?"保存修改":"记下这笔"}</button>
              {editingRecordId && <button type="button" className="secondary-danger" onClick={()=>removeUsage(editingRecordId)}>删除支出</button>}
            </form>}

            {panel === "item" && (
              <form onSubmit={addItem}>
                <label><span>东西叫什么</span><input autoFocus value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="例如：娃娃菜" required /></label>
                <div className="field-row">
                  <label><span>买了多少钱</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={itemAmount} onChange={(event) => setItemAmount(event.target.value)} placeholder="0.00" required /></div></label>
                  <label><span>放在哪一类</span><select value={itemCategory} onChange={(event) => setItemCategory(event.target.value as ItemCategory)}><option>食材</option><option>日用</option><option>其他</option></select></label>
                </div>
                <div className="field-row">
                  <label><span>分摊方式</span><select value={itemUsePlan} onChange={(event) => setItemUsePlan(event.target.value as UsePlan)}><option value="unknown">暂时不确定</option><option value="known">按数量或次数</option></select></label>
                  {itemUsePlan === "known" && <label><span>总数量</span><input type="number" inputMode="numeric" min="1" step="1" value={itemTotalUses} onChange={(event) => setItemTotalUses(event.target.value)} placeholder="例如：8" required /></label>}
                </div>
                {itemUsePlan==="known" && <label>单位<select value={unit} onChange={e=>setUnit(e.target.value)}>{["次","个","只","片","包","瓶","克","毫升"].map(u=><option key={u}>{u}</option>)}</select></label>}
                <label><span>支付日期</span><input type="date" value={itemDate} onChange={(event) => setItemDate(event.target.value)} required /></label>
                <label><span>规格（选填）</span><input value={spec} onChange={e=>setSpec(e.target.value)}/></label>
                <label><span>有效期至（选填）</span><input type="date" value={expires} onChange={event=>setExpires(event.target.value)}/></label>
                <button className="submit-button" type="submit">{editingItem?"保存修改":"收进置物间"}</button>
              </form>
            )}

            {panel === "record" && (
              <form onSubmit={saveRecord}>
                <label><span>这次是什么</span><input value={recordTitle} onChange={(event) => setRecordTitle(event.target.value)} placeholder="例如：今天晚饭" /></label>
                <label><span>使用日期和时间</span><input type="datetime-local" value={recordDateTime} onChange={(event) => setRecordDateTime(event.target.value)} required /></label>
                {selectedIds.some(id=>itemById(id)?.category==="食材") && mealPicker}
                {photoField}
                <fieldset>
                  <legend>勾选这次用到的东西</legend>
                  <div className="check-list">
                    {recordChoiceItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <div className={`check-row ${checked ? "checked" : ""}`} key={item.id}>
                          <button type="button" className="item-check" onClick={() => toggleSelected(item.id)} aria-pressed={checked}>
                            <span>{checked ? "✓" : ""}</span><b>{item.name}</b><small>已用 {item.useCount} {item.unit||'次'}</small>
                          </button>
                          {checked && picker(item,true)}
                          {checked && !item.totalUses && !editingRecordId && <label className="finish-check"><input type="checkbox" checked={finishIds.includes(item.id)} onChange={() => toggleFinished(item.id)} /> 这次正好用完</label>}
                        </div>
                      );
                    })}
                    {recordChoiceItems.length === 0 && <p className="no-items">置物间还没有东西，请先添一件。</p>}
                  </div>
                </fieldset>
                <button className="submit-button" type="submit" disabled={photoBusy || selectedIds.length === 0}>{editingRecordId ? "保存修改" : `提交本次使用${selectedIds.length > 0 ? `（${selectedIds.length} 项）` : ""}`}</button>
                {editingRecordId && <button type="button" className="secondary-danger" onClick={()=>removeUsage(editingRecordId)}>删除这次使用</button>}
              </form>
            )}

            {panel === "import" && (
              <form className="import-form" onSubmit={confirmImportedItems}>
                <label className="upload-zone">
                  <input type="file" accept="image/*" disabled={importStatus==="reading"} onChange={(event) => {void readOrderScreenshot(event.target.files?.[0]);event.target.value="";}} />
                  <span>▣</span>
                  <b>{importStatus === "idle" ? "选择订单截图" : "重新选择截图"}</b>
                  <small>请保留商品名称和右侧实付金额</small>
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
                    <div className="import-message"><b>{importMessage}</b><span>{importDrafts.some(item=>!item.amount)?"有金额无法确认，请对照截图补填":"实付合计 "+money(importDrafts.reduce((sum,row)=>sum+Number(row.amount),0))} · 请核对支付日期</span></div>
                    <div className="import-items">
                      {importDrafts.map((item, index) => (
                        <article className="import-item" key={item.id}>
                          <div className="import-item-head"><b>商品 {index + 1}</b><button type="button" onClick={() => setImportDrafts((current) => current.filter((value) => value.id !== item.id))}>删除</button></div>
                          <label><span>商品名称</span><input value={item.name} onChange={(event) => updateImportDraft(item.id, { name: event.target.value })} required /></label>
                          <div className="import-item-fields">
                            <label><span>实付金额</span><div className="input-with-unit"><i>¥</i><input type="number" inputMode="decimal" min="0.01" step="0.01" value={item.amount} onChange={(event) => updateImportDraft(item.id, { amount: event.target.value })} required /></div></label>
                            <label><span>数量</span><input type="number" inputMode="numeric" min="1" step="1" value={item.quantity} onChange={(event) => updateImportDraft(item.id, { quantity: event.target.value })} /></label>
                            <label><span>总量（{item.unit || "次"}）</span><input type="number" inputMode="numeric" min="1" step="1" value={item.totalUses} onChange={(event) => updateImportDraft(item.id, { totalUses: event.target.value })} placeholder="不确定可留空" /></label>
                            <label><span>分类</span><select value={item.category} onChange={(event) => updateImportDraft(item.id, { category: event.target.value as ItemCategory })}><option>食材</option><option>日用</option><option>其他</option></select></label>
                          </div>
                          <label><span>规格</span><input value={item.spec} onChange={(event) => updateImportDraft(item.id, { spec: event.target.value })} placeholder="可不填" /></label>
                          <label><span>有效期至（选填）</span><input type="date" value={item.expires||""} onChange={e=>updateImportDraft(item.id,{expires:e.target.value})}/></label>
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
                      <span>{syncStatus==="synced"?"✓":"↻"}</span>
                      <div><b>{conflict?"等待处理冲突":syncStatus==="error"?"尚未同步，联网后重试":"自动同步"}</b><small>{syncMessage || "每次修改都会保存到云端"}</small></div>
                    </div>
                    <button type="button" className="submit-button" onClick={()=>synchronize(syncSession)}>立即同步</button>
                    <label><span>你的同步码</span><div className="sync-code-display"><b>{syncSession.code}</b><button type="button" onClick={() => navigator.clipboard?.writeText(syncSession.code)}>复制</button></div></label>
                    <div className="form-tip"><b>在另一台设备使用</b><span>打开网站，点击“开启同步”，输入这组同步码和原来的密码。</span></div>
                    <button className="secondary-danger" type="button" onClick={disconnectSync}>退出并隐藏账本</button>
                  </>
                ) : (
                  <>
                    <div className="form-tip"><b>打开自己的账本</b><span>连接已有账本时，本机独立记录不会自动合并。创建新账本时会带入本机记录。</span></div>
                    <label><span>同步码</span><div className="sync-code-input"><input value={syncCode} onChange={(event) => setSyncCode(displaySyncCode(event.target.value))} autoCapitalize="characters" autoComplete="username" placeholder="例如：ABCD-EFGH-JKLM" required /><button type="button" onClick={() => setSyncCode(createSyncCode())}>换一个</button></div></label>
                    <label><span>密码</span><input type="password" value={syncPassword} onChange={(event) => setSyncPassword(event.target.value)} autoComplete="current-password" minLength={8} placeholder="至少 8 位，请妥善记住" required /></label>
                    <div className={`sync-message ${syncStatus === "error" ? "error" : ""}`} role="status">{syncMessage}</div>
                    <button className="submit-button" type="submit" disabled={syncStatus === "connecting"}>{syncStatus === "connecting" ? "正在连接…" : "开始同步"}</button>
                    <small className="sync-privacy">密码只用于生成设备密钥，云端保存的是加密后的数据；密码遗失后无法找回。</small>
                  </>
                )}
              </form>
            )}

            {panel==="sync" && <>
              {lastSync && <p className="last-sync">最近同步成功 · {lastSync}</p>}
              {conflict && <section className="resolve"><b>选择冲突记录的版本</b><p>{conflict.summary}</p>
                {(["local","cloud"] as const).map(side=><button key={side} type="button" onClick={()=>{if(window.confirm("所有冲突记录均保留"+(side==="local"?"本机":"云端")+"版本，确定继续？"))void synchronize(conflict.session,conflict.first,side);}}>保留{side==="local"?"本机":"云端"}</button>)}
              </section>}
              {[true,false].map(trash=><details key={String(trash)} className="transfer"><summary>{trash?"回收站":"历史备份"}</summary>
                <p>仅本机保存，最多 10 {trash?"项删除":"次变更前的账本"}</p>
                {history.filter(x=>!!x.deleted===trash).map(x=><div key={x.time} className="restore-row">
                  <span>{x.label}<small>{new Date(x.time).toLocaleString("zh-CN")}</small></span>
                  {x.deleted && data[x.deleted.kind].some(row=>row.id===x.deleted?.id)?<small>已存在</small>:<button onClick={()=>restore(x)}>恢复</button>}
                </div>)}
              </details>)}
              <details className="transfer"><summary>本机隐私锁 · {hasLock?"已开启":"未开启"}</summary>
                <p>重新打开或切回网页时锁定。仅遮挡页面，请牢记隐私码。</p>
                {hasLock && <button className="submit-button" onClick={()=>{setPin("");setPanel(null);lock(true);}}>立即锁定</button>}
                {pinForm}
              </details>
            </>}
            {panel==="sync" && <details className="transfer"><summary>加密文件互传</summary>
              <p>两台设备使用同一个文件密码。导入会合并新增记录，不同步删除。</p>
              <input type="password" placeholder="文件密码，至少 8 位" aria-label="文件密码" autoComplete="new-password" value={filePassword} onChange={e=>setFilePassword(e.target.value)}/>
              <button type="button" className="submit-button" onClick={()=>transfer()}>导出加密账本</button>
              <label>导入加密账本<input type="file" accept=".json,application/json" onChange={e=>{const f=e.target.files?.[0];if(f) void transfer(f);e.target.value="";}}/></label>
            </details>}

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
      {viewer && <button className="meal-viewer" type="button" autoFocus onClick={()=>showPhoto("")} onKeyDown={e=>{if(e.key==="Escape")showPhoto("");}} aria-label="关闭照片"><img src={viewer} alt="记录照片"/><span>×</span></button>}
    </main>
  );
}
