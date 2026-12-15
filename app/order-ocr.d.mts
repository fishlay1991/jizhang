export function knownName(row:{name:string;amount:string;spec:string},items:{name:string;amount:number;spec?:string}[]):string;
type Rect = {left:number;top:number;width:number;height:number};
type Region={title:Rect;price:Rect;count:number;decimals:number};
export function orderRegions(pixels:Uint8ClampedArray,width:number,height:number):Region[];
export function readProduct(region:Region,title:string,price:string):{name:string;amount:string;unit:string;totalUses:string;spec:string;quantity:string;category:"食材"};
export function readExpense(text:string):{amount:string;note:string;time:string};
