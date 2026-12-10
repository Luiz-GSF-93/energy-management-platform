export const TRADING_QUOTE_REFRESH_MS = 90_000;
export const TRADING_SCATTER_THRESHOLD = 6;

export type QuotePoint = {
  id:string;
  quoteId:string;
  supplierKey:string;
  supplier:string;
  energy:string;
  price:number;
  receivedAt:string;
  title:string;
  supply?:string;
  supplyAt?:number;
  terms?:string;
  validUntil?:string;
  rank?:number|null;
  score?:number|null;
};

export const energyLabels:Record<string,string> = {
  CONVENTIONAL:'Convencional',
  INCENTIVIZED_50:'Incentivada 50%',
  INCENTIVIZED_100:'Incentivada 100%',
};

export function quoteSummary(points:QuotePoint[]) {
  const receipts=new Map<string,number>();
  let min=Infinity,max=-Infinity;
  for(const p of points){
    if(!Number.isFinite(p.price)||p.price<=0)continue;
    min=Math.min(min,p.price);max=Math.max(max,p.price);
    const at=Date.parse(p.receivedAt);
    if(Number.isFinite(at))receipts.set(p.quoteId,Math.max(at,receipts.get(p.quoteId)??at));
  }
  const times=Array.from(receipts.values()).sort((a,b)=>b-a);
  return {min:Number.isFinite(min)?min:null,max:Number.isFinite(max)?max:null,
    spread:Number.isFinite(min)?max-min:null,percent:Number.isFinite(min)?(max-min)/min*100:null,
    latest:times[0]??null,interval:times.length>1?(times[0]-times[1])/60_000:null};
}

export function quoteColors(keys:string[]) {
  const used=new Set<number>();
  return new Map(Array.from(new Set(keys)).sort().map(key=>{
    let hash=2166136261;
    for(const char of key)hash=Math.imul(hash^char.charCodeAt(0),16777619);
    let hue=(hash>>>0)%360,step=0;
    while(used.has(hue)&&step++<360)hue=(hue+137)%360;
    used.add(hue);
    return [key,`hsl(${hue} 74% 49%)`];
  }));
}
