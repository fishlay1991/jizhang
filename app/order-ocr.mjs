export function knownName(row,items) {
  const name=row.name.replace(/\s/g,"");
  if (!row.spec || name.length<4 || !row.amount) return row.name;
  const matches=items.filter(item=>item.amount===Number(row.amount) &&
    item.spec?.split(" · ")[0]===row.spec &&
    item.name.replace(/\s/g,"").endsWith(name.slice(-4)));
  return matches.length===1 && /[A-Z]{3,}\s/.test(row.name) ? matches[0].name : row.name;
}

// Locate dark title lines beside right-aligned prices, ignoring grey metadata.
function bands(start,end,active,gap=1) {
  const out=[];
  for(let i=start;i<end;i++) if(active(i)){
    const last=out.at(-1);
    if(last && i-last[1]<=gap) last[1]=i+1;
    else out.push([i,i+1]);
  }
  return out;
}

export function orderRegions(pixels,width,height) {
  const x=f=>Math.round(width*f);
  const dark=(i,j)=>pixels[(j*width+i)*4]<135;
  const lines=(a,b)=>bands(0,height,j=>{
    let count=0;
    for(let i=x(a);i<x(b);i++) if(dark(i,j)&&++count>x(.009)) return true;
    return false;
  },x(.003)).filter(([a,b])=>b-a>x(.013)&&b-a<x(.065));
  const left=lines(.25,.50), right=lines(.76,.95);
  const regions=[];
  for(const [top,end] of right) {
    const pos=left.findIndex(([a,b])=>a<end && b>top);
    if(pos<0) continue;
    const size=end-top, digits=[], seen=new Set(), components=[];
    for(let j=top;j<end;j++) for(let i=x(.74);i<x(.96);i++) {
      if(!dark(i,j)||seen.has(j*width+i)) continue;
      const queue=[j*width+i];
      let a=i,b=i+1,low=j,high=j;
      while(queue.length){
        const point=queue.pop();
        if(seen.has(point)||pixels[point*4]>=135) continue;
        seen.add(point);
        const y=Math.floor(point/width), col=point%width;
        a=Math.min(a,col);b=Math.max(b,col+1);low=Math.min(low,y);high=Math.max(high,y);
        if(y>top) queue.push(point-width);
        if(y+1<end) queue.push(point+width);
        if(col>x(.74)) queue.push(point-1);
        if(col<x(.96)) queue.push(point+1);
      }
      if(b-a>1 && high-low>1) components.push({a,b,low,high});
    }
    for(const {a,b,low,high} of components.sort((u,v)=>v.a-u.a)){
      if(high-low<size*.35 && low>top+size*.6) digits.unshift({a,b,dot:true});
      else if(high-low>size*.76 && b-a<size*.85) digits.unshift({a,b,dot:false});
      else break;
    }
    if(!digits.length || digits.at(-1).b<x(.85)) continue;
    const dot=digits.findIndex(d=>d.dot);
    const decimals=dot<0?0:digits.length-dot-1;
    if(decimals>2 || dot===0) continue;
    const [start,bottom]=left[pos];
    let last=bottom;
    for(const [a,b] of left.slice(pos+1)){
      if(a-last>x(.033)||b-start>x(.15)) break;
      last=b;
    }
    const rect=(l,t,r,b)=>({left:l,top:Math.max(0,t),width:r-l,height:Math.min(height,b)-Math.max(0,t)});
    regions.push({
      title:rect(x(.238),start-x(.009),x(.70),last+x(.009)),
      price:rect(digits[0].a-2,top-x(.008),digits.at(-1).b+x(.009),end+x(.008)),
      decimals,count:digits.length-(dot<0?0:1)
    });
  }
  return regions;
}

export function readProduct(region,title,price) {
  const compact=title.replace(/\s+/g,"").replace(/秒杀价|促销价|超值/g,"")
    .replace(/[【\[][^】\]]*[】\]]+/g,"").replace(/[【】\[\]]/g,"");
  const pack=compact.match(/[（(](\d+)(只|个|片|包|瓶|袋)[）)]/);
  const spec=compact.match(/\d+(?:\.\d+)?(?:kg|g|克|斤|ml|L|毫升)/i)?.[0]??"";
  const name=compact.replace(spec,"").replace(pack?.[0]??"","")
    .replace(/([a-z])([\u4e00-\u9fa5])/ig,"$1 $2")
    .replace(/测菜组合|刷菜组合/g,"涮菜组合").replace(/麻辣汤涮菜/,"麻辣烫涮菜");
  const numeric=price.replace(/\s/g,"");
  const digits=numeric.replace(/\./g,"");
  const valid=/^\d+(\.\d{1,2})?$/.test(numeric)&&digits.length===region.count&&region.decimals>0;
  return {name,spec,amount:valid?(Number(digits)/10**region.decimals).toFixed(2):"",
    quantity:"1",totalUses:pack?.[1]??"",unit:pack?.[2]??"次",category:"食材"};
}
// Prefer explicit payment totals. Multiple item prices are not an order total.
export function readExpense(text) {
  const lines=text.normalize("NFKC").replace(/[ \t\u3000]+/g,"").replace(/[￥羊]/g,"¥").split(/\r?\n/).filter(Boolean);
  const prices=[new Set(),new Set(),new Set()];
  let time="",note="";
  for(let i=0;i<lines.length;i++){
    const line=lines[i], pair=line+"\n"+(lines[i+1]||"");
    const date=pair.match(/(?:支付时间|付款时间|交易时间|支付成功时间)[:：]?\s*(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?(\d\d):(\d\d)/);
    if(date){
      const [,y,m,d,h,min]=date;
      const value=y+"-"+m.padStart(2,"0")+"-"+d.padStart(2,"0")+"T"+h+":"+min;
      if(Number.isFinite(Date.parse(value))&&new Date(value).getDate()===Number(d))time=value;
    }
    const title=line.match(/^(?:商户全称|商户名称|收款方|店铺名称|商家名称|商品说明):?(.{2,40})$/);
    if(title && !note)note=title[1];
    const label=line.match(/实付合计|合计实付|实付款|实际付款|实际支付|订单实付|实付金额|支付金额|付款金额|实付|合计|总计/);
    if(!label && !/^[-−]?¥/.test(line))continue;
    if(!label && /(?:优惠|退款|原价|配送费|红包|折扣|减免)/.test(lines[i-1]||""))continue;
    const rest=label?pair.slice(label.index+label[0].length):line;
    const n=rest.match(/^[:：]?\s*(?:[-−]?¥)?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)(?:元)?(?:$|\n)/);
    if(!n)continue;
    const amount=Number(n[1].replaceAll(",",""));
    if(amount>0) prices[!label?2:/^(合计|总计)$/.test(label[0])?1:0].add(amount.toFixed(2));
  }
  const matches=prices.find(set=>set.size);
  return {amount:matches?.size===1?[...matches][0]:"",note,time};
}
