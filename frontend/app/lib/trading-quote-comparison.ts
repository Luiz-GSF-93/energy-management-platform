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
  // Use separated color families first so two suppliers cannot end up with neighboring hues.
  const hues=[213,32,151,278,186,53,328,113,2,245,79,169];
  return new Map(Array.from(new Set(keys)).sort().map((key,index)=>{
    const series=Math.floor(index/hues.length);
    const hue=(hues[index%hues.length]+series*11)%360;
    const saturation=series%2===0?88:67;
    const lightness=series===0?53:[41,64,48,58][(series-1)%4];
    return [key,`hsl(${hue} ${saturation}% ${lightness}%)`];
  }));
}
