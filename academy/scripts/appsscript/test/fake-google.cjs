// Emulates the Google services Code.gs uses, plus a fake Razorpay. Runs the real files.
const fs=require("fs"),vm=require("vm"),http=require("http"),crypto=require("crypto"),path=require("path");
const dir=path.resolve(__dirname,"../../../../appsscript")+"/";
const props={},cache=new Map(),mail=[],rzp={},clock={skew:0};
const now=()=>Date.now()+clock.skew;
class Sheet{constructor(n){this.name=n;this.rows=[];this.max=3;}
 getMaxRows(){return this.max}getLastRow(){let i=this.rows.length;while(i&&!(this.rows[i-1]||[]).some(x=>x!==""&&x!==undefined))i--;return i}
 insertRowsAfter(a,n){this.max+=n}setFrozenRows(){}
 getRange(r,c,h=1,w=1){if(r<1||h<1||r+h-1>this.max)throw new Error("Those rows are out of bounds.");const s=this;return{setNumberFormat(){return this},
  setValues(v){if(v.length!==h||v[0].length!==w)throw new Error("size mismatch");v.forEach((row,i)=>{s.rows[r-1+i]??=[];row.forEach((x,j)=>{if(String(x).length>50000)throw new Error("cell too long");if(/^[=+]/.test(x))s.formula=x;s.rows[r-1+i][c-1+j]=x})})},
  getValues(){return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>s.rows[r-1+i]?.[c-1+j]??""))}}}}
const books={};
const DateX=class extends Date{constructor(...a){a.length?super(...a):super(now())}static now(){return now()}};
const g={console:{log(){},error:(...a)=>g.errors.push(a.join(" "))},errors:[],Date:DateX,
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=String(v)}})},
 CacheService:{getScriptCache:()=>({get:k=>{const v=cache.get(k);return v&&v.e>now()?v.v:null},put:(k,v,s)=>{if(typeof v!=="string")throw new Error("string only");cache.set(k,{v,e:now()+s*1000})},remove:k=>cache.delete(k)})},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(g.held)throw new Error("NESTED LOCK");g.held=true;return true},releaseLock:()=>{g.held=false}})},
 SpreadsheetApp:{create:()=>{const id="sheet1";books[id]={};return{getId:()=>id,insertSheet:n=>books[id][n]=new Sheet(n)}},openById:id=>({getSheetByName:n=>books[id][n]}),flush(){}},
 ScriptApp:{getProjectTriggers:()=>g.trig||[],newTrigger:f=>({timeBased(){return this},everyDays(){return this},atHour(){return this},create(){g.trig=[{getHandlerFunction:()=>f}]}})},
 MailApp:{getRemainingDailyQuota:()=>100,sendEmail:m=>mail.push(m)},
 Utilities:{getUuid:()=>crypto.randomUUID(),base64Encode:s=>Buffer.from(s).toString("base64"),base64EncodeWebSafe:s=>Buffer.from(s).toString("base64").replace(/\+/g,"-").replace(/\//g,"_"),base64DecodeWebSafe:s=>[...Buffer.from(s,"base64url")],newBlob:b=>({getDataAsString:()=>Buffer.from(b).toString()}),computeHmacSha256Signature:(t,k)=>[...crypto.createHmac("sha256",k).update(t).digest()]},
 UrlFetchApp:{fetch:(u,o)=>{const R=(c,b)=>({getResponseCode:()=>c,getContentText:()=>JSON.stringify(b)});if(!u.includes("razorpay"))return R(204,{});if(o.headers.Authorization!=="Basic "+Buffer.from("rzp_k:rzp_s").toString("base64"))return R(401,{});
  const p=u.split("/v1")[1];if(o.method==="post"&&p==="/subscriptions"){const b=JSON.parse(o.payload),id="sub_"+(Object.keys(rzp).length+1);return R(200,rzp[id]={id,plan_id:b.plan_id,status:"created",paid_count:0,short_url:"https://rzp.io/i/"+id})}
  const m=p.match(/^\/subscriptions\/(\w+)(\/cancel)?$/);if(!m||!rzp[m[1]])return R(404,{});if(m[2]){if(JSON.parse(o.payload).cancel_at_cycle_end)rzp[m[1]].atEnd=true;else rzp[m[1]].status="cancelled"}return R(200,rzp[m[1]])}},
 HtmlService:{},ContentService:{MimeType:{JSON:1},createTextOutput:t=>({setMimeType:()=>t})}};
const ctx=vm.createContext(g);for(const f of["Code.gs","Content.gs"])vm.runInContext(fs.readFileSync(dir+f,"utf8"),ctx,{filename:f});
g.setup();Object.assign(props,{RAZORPAY_KEY_ID:"rzp_k",RAZORPAY_KEY_SECRET:"rzp_s",RAZORPAY_PLAN_STUDY_100:"p_sm",RAZORPAY_PLAN_STUDY_100_YEARLY:"p_sy",RAZORPAY_PLAN_PREMIUM_300:"p_pm",RAZORPAY_PLAN_PREMIUM_300_YEARLY:"p_py"});
const pay=(id,months=1)=>Object.assign(rzp[id],{status:"active",paid_count:rzp[id].paid_count+1,current_start:Math.floor(now()/1000),current_end:Math.floor(now()/1000)+months*30*86400});
module.exports={g,props,cache,mail,rzp,clock,pay,books,call:(action,d={})=>JSON.parse(g.doPost({postData:{contents:JSON.stringify({action,...d})}})),
 listen:port=>http.createServer((q,r)=>{if(q.method==="POST"){let b="";q.on("data",x=>b+=x).on("end",()=>{r.setHeader("content-type","application/json");r.end(g.doPost({postData:{contents:b}}))})}else{r.setHeader("content-type","text/html");r.end(fs.readFileSync(dir+"index.html","utf8").replace("BISCS_API_URL = ''","BISCS_API_URL = '/exec'"))}}).listen(port)};
