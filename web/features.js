// On/off switches for features people may not want. Everything defaults to on.
const KEY='cheklst.features.v1';
const read=()=>{try{return JSON.parse(localStorage.getItem(KEY))||{};}catch{return {};}};
export const feature=name=>read()[name]!==false;
export function setFeature(name,on){const f=read();f[name]=!!on;try{localStorage.setItem(KEY,JSON.stringify(f));}catch{}}
