"use client";
import { useState, useCallback, useRef, KeyboardEvent } from "react";
import { generateRestoreKeyPair, openVault, restoreText, type RestoreVault } from "@/lib/shield/vault";

interface Finding { type: string; label: string; sev: string; count: number; hipaaIdentifier?: number; }
interface TermToken { token: string; count: number; }
interface ScanResult {
  action: "CLEAN" | "TOKENIZED" | "BLOCKED";
  sanitized: string | null;
  findings: Finding[];
  terms: TermToken[];
  healthFound: string[];
  riskScore: number;
  riskLevel: string;
  isClean: boolean;
  totalFindings: number;
  criticalCount: number;
  tenantId: string;
  isDemo: boolean;
  audit: "written" | "not_configured" | "failed";
  vault: RestoreVault | null;
  restore: "sealed" | "not_configured" | "nothing_to_restore";
  shieldVersion: string;
  timestamp: string;
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=DM+Mono:wght@300;400;500&family=Outfit:wght@300;400;500;600;700&display=swap');
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{background:#07101f;font-family:'Outfit',sans-serif;color:#eef2f8;min-height:100vh}
.page{min-height:100vh;background:#07101f;position:relative}
.page::before{content:'';position:fixed;inset:0;z-index:0;pointer-events:none;
  background:radial-gradient(ellipse 80% 50% at 10% 5%,rgba(0,212,184,0.08) 0%,transparent 55%),
  radial-gradient(ellipse 60% 60% at 90% 90%,rgba(128,96,204,0.07) 0%,transparent 55%)}
.wrap{max-width:720px;margin:0 auto;padding:0 20px 60px;position:relative;z-index:1}
.hero{position:relative;z-index:1;text-align:center;padding:52px 20px 36px}
.hero-badge{display:inline-flex;align-items:center;gap:8px;font-family:'DM Mono',monospace;font-size:11px;color:#4ade80;background:rgba(74,222,128,.08);border:1px solid rgba(74,222,128,.2);padding:6px 16px;border-radius:20px;margin-bottom:24px;letter-spacing:.1em}
.hero-dot{width:7px;height:7px;border-radius:50%;background:#4ade80;animation:pulse 2s infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
.hero-title{font-family:'Playfair Display',serif;font-size:clamp(30px,6vw,50px);font-weight:700;line-height:1.1;margin-bottom:14px}
.hero-title span{color:#00d4b8}
.hero-sub{font-size:clamp(13px,2vw,16px);color:#7a9bbf;max-width:520px;margin:0 auto 20px;line-height:1.7}
.hero-by{font-family:'DM Mono',monospace;font-size:11px;color:#7a9bbf}
.hero-by strong{color:#d4a843}
.tabs{display:flex;justify-content:center;gap:8px;padding:0 20px 36px;flex-wrap:wrap;position:relative;z-index:1}
.tab{padding:9px 20px;border-radius:24px;border:1px solid rgba(0,212,184,.15);background:rgba(255,255,255,.04);color:#7a9bbf;font-size:13px;font-weight:500;cursor:pointer;font-family:'Outfit',sans-serif;transition:all .2s}
.tab.on{background:linear-gradient(135deg,#00d4b8,#00b89e);color:#07101f;font-weight:700;border-color:transparent;box-shadow:0 4px 16px rgba(0,212,184,.28)}
.card{background:rgba(255,255,255,.04);border:1px solid rgba(0,212,184,.15);border-radius:20px;padding:22px;margin-bottom:16px}
.card-title{font-size:16px;font-weight:700;margin-bottom:6px}
.card-sub{font-size:13px;color:#7a9bbf;line-height:1.6;margin-bottom:18px}
.lbl{font-family:'DM Mono',monospace;font-size:10px;color:#00d4b8;text-transform:uppercase;letter-spacing:.15em;margin-bottom:8px}
.textarea{width:100%;background:rgba(255,255,255,.05);border:1px solid rgba(0,212,184,.2);border-radius:14px;padding:16px;font-size:13px;color:#eef2f8;font-family:'Outfit',sans-serif;outline:none;resize:vertical;min-height:130px;line-height:1.6}
.textarea::placeholder{color:#7a9bbf}
.textarea:focus{border-color:rgba(0,212,184,.4)}
.counters{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:16px}
.counter{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px 8px;text-align:center}
.counter-val{font-family:'DM Mono',monospace;font-size:24px;font-weight:500;line-height:1;margin-bottom:4px}
.counter-lbl{font-size:10px;color:#7a9bbf;line-height:1.3}
.btn-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.btn-primary{padding:12px 24px;border-radius:12px;border:none;background:linear-gradient(135deg,#00d4b8,#00b89e);color:#07101f;font-size:13px;font-weight:700;cursor:pointer;font-family:'Outfit',sans-serif}
.btn-primary:disabled{opacity:.5;cursor:not-allowed}
.btn-sec{padding:10px 18px;border-radius:12px;border:1px solid rgba(0,212,184,.2);background:rgba(255,255,255,.04);color:#7a9bbf;font-size:12px;font-weight:500;cursor:pointer;font-family:'Outfit',sans-serif}
.btn-sec:hover{border-color:rgba(0,212,184,.4);color:#00d4b8}
.result{margin-top:20px;border-radius:16px;overflow:hidden;border:1px solid rgba(0,212,184,.15)}
.result-hdr{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:rgba(255,255,255,.05)}
.result-title{font-size:14px;font-weight:700}
.rbadge{font-family:'DM Mono',monospace;font-size:10px;padding:4px 12px;border-radius:8px;font-weight:600}
.rC{background:rgba(232,82,110,.2);color:#e8526e;border:1px solid rgba(232,82,110,.3)}
.rH{background:rgba(249,115,22,.2);color:#f97316;border:1px solid rgba(249,115,22,.3)}
.rM{background:rgba(212,168,67,.2);color:#d4a843;border:1px solid rgba(212,168,67,.3)}
.rL{background:rgba(74,222,128,.15);color:#4ade80;border:1px solid rgba(74,222,128,.25)}
.rOK{background:rgba(0,212,184,.12);color:#00d4b8;border:1px solid rgba(0,212,184,.2)}
.result-body{padding:18px}
.finding{display:flex;gap:12px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.finding:last-child{border-bottom:none}
.finding-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;margin-top:5px}
.finding-label{font-size:12px;font-weight:600;margin-bottom:2px}
.finding-meta{font-family:'DM Mono',monospace;font-size:10px;color:#7a9bbf}
.finding-ex{font-family:'DM Mono',monospace;font-size:9px;color:#e8526e;margin-top:3px;background:rgba(232,82,110,.08);padding:2px 6px;border-radius:4px;display:inline-block}
.zk-box{margin-top:14px;padding:14px 16px;background:rgba(0,212,184,.06);border:1px solid rgba(0,212,184,.18);border-radius:12px}
.zk-title{font-family:'DM Mono',monospace;font-size:10px;color:#00d4b8;margin-bottom:10px;text-transform:uppercase;letter-spacing:.12em}
.zk-row{display:flex;align-items:center;gap:10px;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid rgba(0,212,184,.1)}
.zk-row:last-child{margin-bottom:0;padding-bottom:0;border-bottom:none}
.zk-term{font-size:12px;font-weight:600;color:#eef2f8;width:120px;flex-shrink:0}
.zk-arrow{color:#7a9bbf;font-size:12px;flex-shrink:0}
.zk-token{font-family:'DM Mono',monospace;font-size:11px;color:#00d4b8;background:rgba(0,212,184,.1);padding:3px 8px;border-radius:6px;border:1px solid rgba(0,212,184,.2)}
.zk-note{font-size:10px;color:#7a9bbf;margin-top:10px;font-family:'DM Mono',monospace;line-height:1.5}
.sanitized-box{margin-top:14px;padding:14px;background:rgba(74,222,128,.05);border:1px solid rgba(74,222,128,.18);border-radius:12px}
.sanitized-lbl{font-family:'DM Mono',monospace;font-size:9px;color:#4ade80;text-transform:uppercase;letter-spacing:.12em;margin-bottom:8px}
.sanitized-text{font-size:12px;color:#eef2f8;line-height:1.6;font-family:'DM Mono',monospace;word-break:break-word}
.restore-box{margin-top:14px;padding:14px 16px;background:rgba(212,168,67,.06);border:1px solid rgba(212,168,67,.25);border-radius:12px}
.restore-lbl{font-family:'DM Mono',monospace;font-size:10px;color:#d4a843;text-transform:uppercase;letter-spacing:.12em;margin-bottom:8px}
.restore-note{font-size:11px;color:#7a9bbf;line-height:1.6;margin-bottom:10px}
.restore-input{min-height:90px;font-family:'DM Mono',monospace;font-size:12px;border-color:rgba(212,168,67,.25)}
.restore-input:focus{border-color:rgba(212,168,67,.5)}
.btn-gold{padding:10px 18px;border-radius:12px;border:none;background:linear-gradient(135deg,#d4a843,#b88a2a);color:#07101f;font-size:12px;font-weight:700;cursor:pointer;font-family:'Outfit',sans-serif;margin-top:10px}
.btn-gold:disabled{opacity:.5;cursor:not-allowed}
.restore-out{margin-top:12px;padding:12px;background:rgba(255,255,255,.05);border:1px solid rgba(212,168,67,.2);border-radius:10px;font-size:12px;line-height:1.6;color:#eef2f8;word-break:break-word;white-space:pre-wrap}
.restore-meta{font-family:'DM Mono',monospace;font-size:10px;color:#d4a843;margin-top:8px}
.meter-wrap{margin-top:14px}
.meter-row{display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px;color:#7a9bbf}
.meter-bg{height:8px;background:rgba(255,255,255,.06);border-radius:4px;overflow:hidden}
.meter-fill{height:100%;border-radius:4px;transition:width .8s ease}
.clean-state{text-align:center;padding:20px}
.clean-icon{font-size:44px;margin-bottom:10px}
.clean-title{font-size:16px;font-weight:700;color:#4ade80;margin-bottom:6px}
.clean-body{font-size:12px;color:#7a9bbf;line-height:1.6}
.scan-footer{display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.06)}
.scan-footer-l{font-family:'DM Mono',monospace;font-size:9px;color:#7a9bbf}
.scan-footer-r{font-family:'DM Mono',monospace;font-size:9px;color:#4ade80}
.loading{text-align:center;padding:20px;font-family:'DM Mono',monospace;font-size:12px;color:#7a9bbf}
.error-box{margin-top:20px;border-radius:16px;overflow:hidden;border:1px solid rgba(232,82,110,.3);background:rgba(232,82,110,.06)}
.step{display:flex;gap:16px;padding:18px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.step:last-child{border-bottom:none}
.step-num{width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#00d4b8,#8060cc);display:flex;align-items:center;justify-content:center;font-family:'DM Mono',monospace;font-size:14px;font-weight:700;color:#07101f;flex-shrink:0}
.step-title{font-size:14px;font-weight:600;margin-bottom:4px}
.step-body{font-size:12px;color:#7a9bbf;line-height:1.6}
.comp-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.comp-item{display:flex;align-items:flex-start;gap:10px;padding:14px;background:rgba(74,222,128,.04);border:1px solid rgba(74,222,128,.15);border-radius:14px}
.comp-icon{font-size:18px;flex-shrink:0;margin-top:1px}
.comp-name{font-size:12px;font-weight:600;margin-bottom:2px}
.comp-status{font-family:'DM Mono',monospace;font-size:9px;color:#4ade80}
.stat-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-bottom:20px}
.stat{background:rgba(255,255,255,.04);border:1px solid rgba(0,212,184,.15);border-radius:16px;padding:18px;text-align:center}
.stat-val{font-family:'DM Mono',monospace;font-size:22px;font-weight:500;margin-bottom:4px}
.stat-lbl{font-size:11px;color:#7a9bbf;line-height:1.4}
.price-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
.price-card{background:rgba(255,255,255,.04);border:1px solid rgba(0,212,184,.15);border-radius:18px;padding:22px}
.price-card.featured{border-color:rgba(0,212,184,.4);background:rgba(0,212,184,.04)}
.price-tier{font-family:'DM Mono',monospace;font-size:10px;color:#00d4b8;text-transform:uppercase;letter-spacing:.15em;margin-bottom:8px}
.price-name{font-size:18px;font-weight:700;margin-bottom:4px}
.price-amount{font-family:'DM Mono',monospace;font-size:26px;font-weight:500;color:#00d4b8;margin-bottom:4px}
.price-period{font-size:11px;color:#7a9bbf;margin-bottom:16px}
.price-features{list-style:none;display:flex;flex-direction:column;gap:8px}
.price-feature{font-size:12px;color:#7a9bbf;display:flex;gap:8px;line-height:1.4}
.price-feature::before{content:"✓";color:#00d4b8;flex-shrink:0;font-weight:700}
.pilot{background:rgba(212,168,67,.06);border:1px solid rgba(212,168,67,.2);border-radius:16px;padding:22px;margin-top:20px;text-align:center}
.pilot-title{font-size:16px;font-weight:700;margin-bottom:8px}
.pilot-body{font-size:13px;color:#7a9bbf;line-height:1.7;margin-bottom:10px}
.pilot-by{font-family:'DM Mono',monospace;font-size:11px;color:#d4a843}
.footer{text-align:center;padding:36px 20px;border-top:1px solid rgba(0,212,184,.1);position:relative;z-index:1}
.footer-name{font-family:'Playfair Display',serif;font-size:18px;font-weight:700;margin-bottom:6px}
.footer-name span{color:#00d4b8}
.footer-sub{font-size:12px;color:#7a9bbf;margin-bottom:4px}
.footer-copy{font-family:'DM Mono',monospace;font-size:10px;color:#4a5568}
`;

const MAX_INPUT_LENGTH = 5000;

const SAMPLES = [
  { label:"Tribal Health Worker", text:"Patient James Colbert, enrollment number: 12847 and DOB is 03/15/1978. Phone is 580-555-0142. He needs a revised insulin protocol. Can you suggest a treatment plan that accounts for his family history of cardiac disease? Yakoke." },
  { label:"HR / Employee", text:"Employee Sarah Watkins, SSN 456-78-9012, email sarah.watkins@example.org, started 01/15/2020. Please draft a performance review." },
  { label:"Clinic Note", text:"Clinic note for patient Dana Example, MRN 000-482-117, DOB 07/22/1961, phone 555-010-0199, email dana.example@example.org. Follow-up visit after an A1C of 8.4. Please summarize this visit for the care team." },
  { label:"Clean Query", text:"What are the benefits of preventive health screening programs for rural communities?" },
];

function sevColor(s:string){return s==="CRITICAL"?"#e8526e":s==="HIGH"?"#f97316":s==="MEDIUM"?"#d4a843":"#00d4b8"}
function rbClass(l:string){return l==="CRITICAL"?"rbadge rC":l==="HIGH"?"rbadge rH":l==="MEDIUM"?"rbadge rM":l==="LOW"?"rbadge rL":"rbadge rOK"}

function DemoTab(){
  const [text,setText]=useState("");
  const [result,setResult]=useState<ScanResult|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<string|null>(null);
  // The second end. This device makes the restore key pair. The public half
  // goes to the Shield with each scan. The private half stays in this page's
  // memory, cannot be exported, and is gone when the page closes.
  const keyPair=useRef<Awaited<ReturnType<typeof generateRestoreKeyPair>>|null>(null);
  const [reply,setReply]=useState("");
  const [restored,setRestored]=useState<{text:string;restored:number;unknown:number}|null>(null);
  const [restoreError,setRestoreError]=useState<string|null>(null);

  const scan=useCallback(async()=>{
    if(!text.trim()||loading)return;
    setLoading(true);
    setResult(null);
    setError(null);
    setRestored(null);
    setRestoreError(null);
    try{
      if(!keyPair.current){
        try{keyPair.current=await generateRestoreKeyPair();}catch{keyPair.current=null;}
      }
      const res=await fetch("/api/scan",{method:"POST",headers:{
        "Content-Type":"application/json",
        "x-tenant-id":process.env.NEXT_PUBLIC_SHIELD_TENANT_ID||"demo",
        "Authorization":`Bearer ${process.env.NEXT_PUBLIC_SHIELD_TENANT_KEY||""}`,
      },body:JSON.stringify({text,restorePublicKey:keyPair.current?.publicJwk})});
      if(!res.ok) throw new Error(`Scan failed (${res.status})`);
      const data:ScanResult=await res.json();
      setResult(data);
      setReply(data.sanitized??"");
    }catch(err){
      setError(err instanceof Error?err.message:"Scan failed. Please try again.");
    }finally{
      setLoading(false);
    }
  },[text,loading]);

  const handleKeyDown=useCallback((e:KeyboardEvent<HTMLTextAreaElement>)=>{
    if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();scan();}
  },[scan]);

  const restore=useCallback(async()=>{
    if(!result?.vault||!keyPair.current)return;
    setRestoreError(null);
    try{
      const pairs=await openVault(result.vault,keyPair.current.privateKey);
      setRestored(restoreText(reply,pairs));
    }catch{
      setRestored(null);
      setRestoreError("This device does not hold the key for that vault. Scan again to restore.");
    }
  },[result,reply]);

  const reset=(t?:string)=>{setText(t??"");setResult(null);setError(null);setRestored(null);setRestoreError(null);setReply("");};

  return(
    <div className="wrap">
      <div className="card">
        <div className="card-title">Live Prompt Shield Demo</div>
        <div className="card-sub">Paste any text. The Shield replaces the identifiers it detects and your protected terms with tokens keyed to the tenant's own secret, so the text can go on to an AI system without them. This demo sends what you type to the Shield server for scanning, so use made-up details.</div>
        <div className="lbl">Enter text to protect</div>
        <textarea
          className="textarea"
          placeholder="Type a message or load a sample… (Ctrl+Enter to scan)"
          value={text}
          maxLength={MAX_INPUT_LENGTH}
          aria-label="Text to scan for sensitive data"
          onChange={e=>{setText(e.target.value);setResult(null);setError(null);setRestored(null);setRestoreError(null);}}
          onKeyDown={handleKeyDown}
        />
        {result&&(
          <div className="counters" role="status" aria-label="Scan summary">
            <div className="counter"><div className="counter-val" style={{color:result.totalFindings>0?"#e8526e":"#4ade80"}}>{result.totalFindings}</div><div className="counter-lbl">Total Findings</div></div>
            <div className="counter"><div className="counter-val" style={{color:result.criticalCount>0?"#e8526e":"#4ade80"}}>{result.criticalCount}</div><div className="counter-lbl">Critical Identifiers</div></div>
            <div className="counter"><div className="counter-val" style={{color:result.terms.length>0?"#00d4b8":"#7a9bbf"}}>{result.terms.length}</div><div className="counter-lbl">Protected Terms</div></div>
            <div className="counter"><div className="counter-val" style={{color:result.healthFound.length>0?"#d4a843":"#7a9bbf"}}>{result.healthFound.length}</div><div className="counter-lbl">Health Terms</div></div>
          </div>
        )}
        <div className="btn-row">
          <button className="btn-primary" onClick={scan} disabled={loading||!text.trim()} aria-busy={loading}>
            {loading?"Scanning…":"🛡 Scan for Sensitive Data"}
          </button>
          {SAMPLES.map((s,i)=><button key={i} className="btn-sec" onClick={()=>reset(s.text)}>{s.label}</button>)}
          {text&&<button className="btn-sec" onClick={()=>reset()}>Clear</button>}
        </div>
      </div>

      {loading&&<div className="loading" role="status" aria-live="polite">🛡 Scanning and tokenizing…</div>}

      {error&&(
        <div className="error-box" role="alert">
          <div className="result-hdr"><div className="result-title">⚠️ Error</div></div>
          <div className="result-body"><p style={{fontSize:13,color:"#e8526e"}}>{error}</p></div>
        </div>
      )}

      {result&&!loading&&(
        <div className="result" role="region" aria-label="Scan results">
          <div className="result-hdr">
            <div className="result-title">{result.action==="BLOCKED"?"⛔ Blocked: Critical Identifier Found":result.isClean?"✅ Nothing Detected":`⚠️ ${result.findings.length} Identifier Type${result.findings.length!==1?"s":""} Detected`}</div>
            <div className={rbClass(result.isClean?"OK":result.riskLevel)}>{result.isClean?"CLEAN":result.riskLevel} · {result.riskScore}/100</div>
          </div>
          <div className="result-body">
            {result.isClean?(
              <div className="clean-state">
                <div className="clean-icon">🛡️</div>
                <div className="clean-title">Nothing Detected</div>
                <div className="clean-body">The Shield&apos;s patterns and this tenant&apos;s dictionary found nothing to replace. Pattern matching can miss things, so read the text before you send it anywhere.</div>
              </div>
            ):(
              <>
                {result.findings.map((f,i)=>(
                  <div className="finding" key={i}>
                    <div className="finding-dot" style={{background:sevColor(f.sev)}} aria-hidden="true"/>
                    <div>
                      <div className="finding-label">{f.label}</div>
                      <div className="finding-meta">{f.count} instance{f.count!==1?"s":""} · Severity: {f.sev}{typeof f.hipaaIdentifier==="number"?` · HIPAA identifier type ${f.hipaaIdentifier}`:""}</div>
                    </div>
                  </div>
                ))}
                {result.findings.length>0&&(
                  <div className="meter-wrap" aria-label={`Risk score: ${result.riskScore} out of 100`}>
                    <div className="meter-row"><span>Risk Score</span><span style={{color:sevColor(result.riskLevel)}}>{result.riskScore}/100 · {result.riskLevel}</span></div>
                    <div className="meter-bg" role="progressbar" aria-valuenow={result.riskScore} aria-valuemin={0} aria-valuemax={100}>
                      <div className="meter-fill" style={{width:`${result.riskScore}%`,background:`linear-gradient(90deg,${sevColor(result.riskLevel)},${sevColor(result.riskLevel)}88)`}}/>
                    </div>
                  </div>
                )}
              </>
            )}

            {result.terms.length>0&&(
              <div className="zk-box">
                <div className="zk-title">🔒 Tenant-Keyed Tokens · Protected Terms</div>
                {result.terms.map((c,i)=>(
                  <div className="zk-row" key={i}>
                    <div className="zk-token">{c.token}</div>
                    <div className="zk-arrow" aria-hidden="true">×</div>
                    <div className="zk-term">{c.count}</div>
                  </div>
                ))}
                <div className="zk-note">Each protected term is replaced with an HMAC-SHA-256 token keyed by this tenant&apos;s secret. No other tenant shares that secret, and the response never lists which term became which token. In this hosted demo the secret is stored by Sovereign Shield. In an on-premises deployment the Nation holds it.</div>
              </div>
            )}

            {result.action==="BLOCKED"&&(
              <div className="sanitized-box">
                <div className="sanitized-lbl">⛔ Not Forwarded</div>
                <div className="sanitized-text">This text holds a critical identifier, such as a Social Security number, date of birth, tribal ID, medical record number or health plan ID. This tenant&apos;s policy is to stop the request so nothing is sent on. Remove that detail and try again.</div>
              </div>
            )}

            {result.action==="TOKENIZED"&&result.sanitized&&(
              <div className="sanitized-box">
                <div className="sanitized-lbl">✅ Shield Output</div>
                <div className="sanitized-text">{result.sanitized}</div>
                <div style={{fontSize:10,color:"#4ade80",marginTop:8,fontFamily:"'DM Mono',monospace"}}>Detected identifiers and protected terms are replaced with tokens. This is pattern matching, not full de-identification, so review before sending.</div>
              </div>
            )}

            {result.action==="TOKENIZED"&&result.restore==="sealed"&&result.vault&&(
              <div className="restore-box">
                <div className="restore-lbl">🔑 Second End · Restore On This Device</div>
                <div className="restore-note">The Shield sealed {result.vault.count} original value{result.vault.count!==1?"s":""} in a vault using this device&apos;s public key (the lock, ID {result.vault.keyId}). The private key was made in this browser, never left it, and is gone when you close the page. The Shield cannot open the vault. Paste an AI system&apos;s answer below, tokens and all, and this device puts the originals back.</div>
                <textarea
                  className="textarea restore-input"
                  value={reply}
                  aria-label="Tokenized text to restore"
                  onChange={e=>{setReply(e.target.value);setRestored(null);}}
                />
                <button className="btn-gold" onClick={restore} disabled={!reply.trim()}>🔑 Restore Originals</button>
                {restoreError&&<div className="restore-meta" role="alert" style={{color:"#e8526e"}}>{restoreError}</div>}
                {restored&&(
                  <div role="status">
                    <div className="restore-out">{restored.text}</div>
                    <div className="restore-meta">{restored.restored} TOKEN{restored.restored!==1?"S":""} RESTORED ON THIS DEVICE{restored.unknown>0?` · ${restored.unknown} NOT IN THIS VAULT, LEFT AS IS`:""}</div>
                  </div>
                )}
              </div>
            )}

            {result.action==="TOKENIZED"&&result.restore==="not_configured"&&(
              <div className="restore-box">
                <div className="restore-lbl">🔑 Second End · Not Set Up</div>
                <div className="restore-note" style={{marginBottom:0}}>No restore public key is on file for this tenant, so no vault was sealed and these tokens cannot be turned back.</div>
              </div>
            )}

            <div className="scan-footer">
              <div className="scan-footer-l">{result.isDemo?"HOSTED DEMO":"TENANT "+result.tenantId} · {new Date(result.timestamp).toLocaleTimeString()} · Shield v{result.shieldVersion}</div>
              <div className="scan-footer-r">{result.audit==="written"?"AUDIT RECORD WRITTEN":result.audit==="failed"?"AUDIT WRITE FAILED":"AUDIT STORE NOT CONFIGURED"}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function HowTab(){
  return(
    <div className="wrap">
      <div className="card">
        <div className="card-title">How the Shield Works</div>
        <div className="card-sub">Staff are already typing sensitive details into commercial AI tools. The Shield sits in front of those tools and replaces what it detects before the text goes any further.</div>
        {[
          {title:"1. Authenticate the tenant",body:"Every request carries a tenant ID and that tenant's API key. A request without the right key gets nothing back. If no tenant is configured, the Shield refuses to run. There is no default or shared key."},
          {title:"2. Find protected terms",body:"The text is checked against the tenant's own dictionary: language terms, ceremonial words, family or place names, program names. The community decides what is on the list. Longer phrases are matched before the words inside them, and only whole words match."},
          {title:"3. Find identifiers",body:"Patterns look for names with a title, known names supplied by the calling app, phone and fax numbers, email and street addresses, Social Security numbers, dates of birth, tribal and enrollment IDs, medical record and health plan numbers, account, license and device numbers, dates, ZIP codes and IP addresses. Sixteen of the eighteen HIPAA identifier types have a pattern. Patterns can miss things, so this is not full de-identification."},
          {title:"4. Block or tokenize",body:"If the text holds a critical identifier, the tenant's policy decides: stop the request, or replace the value. Everything else that was found is replaced with a token made by HMAC-SHA-256 with the tenant's secret. 'Pashofa' becomes something like [SOVEREIGN_2c36ab9f41d0e7b2]. The same value always gives the same token for one tenant and a different token for any other."},
          {title:"5. Return the tokenized text",body:"The response holds the tokenized text plus categories and counts. It never holds an original value or a readable list of which value became which token. Your app or gateway then sends the tokenized text to the AI system you choose."},
          {title:"6. Seal the way back",body:"The tenant owns a key pair. The Shield holds only the public half, the lock. With it the Shield seals the list of which token stands for which original into a vault and returns the vault with the tokenized text. The Shield cannot open what it just sealed."},
          {title:"7. Restore on the tenant's side",body:"When the AI system answers, the tenant opens the vault with the private half, the key, and the originals go back into the answer. That key stays on a tenant device or the tenant's own node and is never sent to the Shield. In this demo your browser makes the key pair and forgets it when you close the page."},
          {title:"8. Write the audit record",body:"When an audit store is connected, each scan writes one append-only row: tenant, time, decision, and the categories found with counts. The row never contains the text. Every scan response says whether a record was written."},
        ].map((s,i)=>(
          <div className="step" key={i}>
            <div className="step-num" aria-hidden="true">{i+1}</div>
            <div><div className="step-title">{s.title.replace(/^\d+\.\s/,"")}</div><div className="step-body">{s.body}</div></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ComplianceTab(){
  return(
    <div className="wrap">
      <div className="stat-grid">
        {[{val:"16 of 18",lbl:"HIPAA identifier types with a text pattern",c:"#00d4b8"},{val:"1",lbl:"Secret per tenant, never shared between tenants",c:"#4ade80"},{val:"0",lbl:"Original values in a scan response",c:"#4ade80"},{val:"HMAC-SHA-256",lbl:"Keyed hash behind every token",c:"#8060cc"}].map((s,i)=>(
          <div className="stat" key={i}><div className="stat-val" style={{color:s.c}}>{s.val}</div><div className="stat-lbl">{s.lbl}</div></div>
        ))}
      </div>
      <div className="card">
        <div className="card-title">What the Shield Does and Does Not Do</div>
        <div className="card-sub">A plain account of the current build. Nothing here is a certification.</div>
        <div className="comp-grid">
          {[
            {icon:"🏥",name:"HIPAA-aligned",status:"Pattern-based screening. Not a certification and not full de-identification"},
            {icon:"🛡",name:"CARE Principles",status:"Built around a community's authority over its own terms"},
            {icon:"🔒",name:"Protected Terms Dictionary",status:"Each tenant controls its own list"},
            {icon:"🔐",name:"Tenant-Keyed Tokens",status:"One HMAC secret per tenant, no shared key"},
            {icon:"⛔",name:"Critical Identifier Policy",status:"Block or tokenize, set per tenant"},
            {icon:"📊",name:"Audit Record",status:"Append-only row per scan when an audit store is connected"},
            {icon:"🏠",name:"Where the Secret Lives",status:"With Sovereign Shield when hosted. With the Nation when run on its own hardware"},
            {icon:"🧪",name:"Independent Review",status:"Not yet done. Required before any live personal data"},
          ].map((c,i)=>(
            <div className="comp-item" key={i}>
              <div className="comp-icon" aria-hidden="true">{c.icon}</div>
              <div><div className="comp-name">{c.name}</div><div className="comp-status">{c.status}</div></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PricingTab(){
  return(
    <div className="wrap">
      <div style={{textAlign:"center",marginBottom:28}}>
        <div style={{fontFamily:"'Playfair Display',serif",fontSize:26,fontWeight:700,marginBottom:8}}>Licensing</div>
        <div style={{fontSize:14,color:"#7a9bbf",maxWidth:480,margin:"0 auto",lineHeight:1.7}}>For tribal governments, tribal enterprises and community health centers. Indicative annual pricing, confirmed in writing for each engagement.</div>
      </div>
      <div className="price-grid">
        {[
          {tier:"Foundation",name:"Shield Foundation",amount:"$24,000 to $30,000",period:"per year, per organization",featured:false,features:["Hosted Shield service","Identifier detection and tokenization","Your own tenant key","Critical identifier policy","Email support"]},
          {tier:"Sovereign",name:"Shield Sovereign",amount:"$45,000 to $75,000",period:"per year, per organization",featured:true,features:["Everything in Foundation","Your own protected terms dictionary","Append-only audit record","Setup and staff training","Quarterly review"]},
          {tier:"On Your Hardware",name:"Shield On-Premises",amount:"Custom",period:"annual contract",featured:false,features:["Runs on hardware you own","Your Nation holds the key","Gateway in front of your AI tools","Implementation support","Multi-organization deployment"]},
        ].map((p,i)=>(
          <div className={`price-card${p.featured?" featured":""}`} key={i}>
            <div className="price-tier">{p.tier}</div>
            <div className="price-name">{p.name}</div>
            <div className="price-amount">{p.amount}</div>
            <div className="price-period">{p.period}</div>
            <ul className="price-features">{p.features.map((f,j)=><li key={j} className="price-feature">{f}</li>)}</ul>
          </div>
        ))}
      </div>
    </div>
  );
}

const TABS=[{id:"demo",label:"🛡 Live Demo"},{id:"how",label:"⚙️ How It Works"},{id:"compliance",label:"📋 Compliance"},{id:"pricing",label:"💼 Licensing"}];

export default function Shield(){
  const [tab,setTab]=useState("demo");
  return(
    <>
      <style dangerouslySetInnerHTML={{__html:CSS}}/>
      <div className="page">
        <header className="hero">
          <div className="hero-badge"><div className="hero-dot" aria-hidden="true"/>TENANT-KEYED · HMAC-SHA-256 · DEMO</div>
          <h1 className="hero-title">Sovereign<br/><span>Prompt Shield</span></h1>
          <p className="hero-sub">An AI data protection layer built for tribal governments. It finds identifiers, replaces them and your protected terms with tokens made from a key that belongs to your Nation, and can keep an append-only record of every scan.</p>
          <div className="hero-by">Built by <strong>Sovereign Shield Technologies LLC</strong> · Matthew Culwell, Founder</div>
        </header>
        <nav className="tabs" aria-label="Product sections">
          {TABS.map(t=>(
            <button
              key={t.id}
              className={`tab${tab===t.id?" on":""}`}
              onClick={()=>setTab(t.id)}
              aria-current={tab===t.id?"page":undefined}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <main>
          {tab==="demo"&&<DemoTab/>}
          {tab==="how"&&<HowTab/>}
          {tab==="compliance"&&<ComplianceTab/>}
          {tab==="pricing"&&<PricingTab/>}
        </main>
        <footer className="footer">
          <div className="footer-name">Sovereign <span>Shield</span> Technologies LLC</div>
          <div className="footer-sub">Protecting Tribal Data Sovereignty · Project Chikasha AI</div>
          <div className="footer-sub">An independent citizen-founded company. It does not represent or speak for any tribal nation.</div>
          <div className="footer-copy">© 2026 Sovereign Shield Technologies LLC · sovereignhealthcareos.com</div>
        </footer>
      </div>
    </>
  );
}
