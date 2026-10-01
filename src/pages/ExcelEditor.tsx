import React, { useState, useRef, useCallback, useEffect, memo } from "react";
import * as XLSX from "xlsx";
import { collection, query, where, getDocs, onSnapshot, documentId } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Download, Upload, Plus, Bold, Italic, Underline, AlignLeft, AlignCenter, AlignRight, Merge, Undo2, Redo2, FileSpreadsheet, Database, X, Check, Loader2 } from "lucide-react";
import { UserProfile, Course } from "../types";

/* Types */
interface CS { bold?:boolean;italic?:boolean;underline?:boolean;color?:string;bg?:string;align?:"left"|"center"|"right";fontSize?:number; }
interface MR { r1:number;c1:number;r2:number;c2:number; }
interface SD { id:string;name:string;cells:Record<string,string>;styles:Record<string,CS>;merges:MR[];colWidths:number[];rowCount:number;colCount:number; }
interface Sel { r1:number;c1:number;r2:number;c2:number; }

const DR=50,DC=26,DW=100,RH=26,RHW=46;
const mk=(id:string,n:string):SD=>({id,name:n,cells:{},styles:{},merges:[],colWidths:Array(DC).fill(DW),rowCount:DR,colCount:DC});
const K=(r:number,c:number)=>`R${r}C${c}`;
const CL=(c:number)=>c<26?String.fromCharCode(65+c):`${String.fromCharCode(64+Math.floor(c/26))}${String.fromCharCode(65+(c%26))}`;

/* Formula engine */
function rangeVals(s:string,cells:Record<string,string>):number[]{
  const v:number[]=[],parts=s.split(",");
  for(const p of parts){
    const m=p.trim().match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if(m){const c1=m[1].charCodeAt(0)-65,r1=parseInt(m[2])-1,c2=m[3].charCodeAt(0)-65,r2=parseInt(m[4])-1;for(let r=r1;r<=r2;r++)for(let c=c1;c<=c2;c++){const n=parseFloat(cells[K(r,c)]??"");if(!isNaN(n))v.push(n);}}
    else{const m2=p.trim().match(/^([A-Z]+)(\d+)$/);if(m2){const n=parseFloat(cells[K(parseInt(m2[2])-1,m2[1].charCodeAt(0)-65)]??"");if(!isNaN(n))v.push(n);}}
  }
  return v;
}
function evalF(expr:string,cells:Record<string,string>):string{
  try{
    const res=expr
      .replace(/([A-Z]+)(\d+)/g,(_,col,row)=>{const c=col.charCodeAt(0)-65,r=parseInt(row)-1;const v=cells[K(r,c)]??"";return v.startsWith("=")?evalF(v.slice(1),cells):(isNaN(Number(v))?"0":v||"0");})
      .replace(/SUM\(([^)]+)\)/gi,(_,a)=>String(rangeVals(a,cells).reduce((x:number,y:number)=>x+y,0)))
      .replace(/AVERAGE\(([^)]+)\)/gi,(_,a)=>{const v=rangeVals(a,cells);return String(v.length?v.reduce((x:number,y:number)=>x+y,0)/v.length:0);})
      .replace(/AVG\(([^)]+)\)/gi,(_,a)=>{const v=rangeVals(a,cells);return String(v.length?v.reduce((x:number,y:number)=>x+y,0)/v.length:0);})
      .replace(/COUNT\(([^)]+)\)/gi,(_,a)=>String(rangeVals(a,cells).length))
      .replace(/MAX\(([^)]+)\)/gi,(_,a)=>String(Math.max(...rangeVals(a,cells))))
      .replace(/MIN\(([^)]+)\)/gi,(_,a)=>String(Math.min(...rangeVals(a,cells))));
    // eslint-disable-next-line no-new-func
    const r=new Function(`"use strict";return (${res})`)();
    return typeof r==="number"?(isFinite(r)?String(Math.round(r*1e10)/1e10):"#ERR"):String(r);
  }catch{return "#ERR";}
}

/* Toolbar button */
const TB=memo(({icon:Icon,label,active,onClick}:{icon:any;label:string;active?:boolean;onClick:()=>void})=>(
  <button title={label} onClick={onClick} className={`flex items-center justify-center w-8 h-8 rounded transition-colors ${active?"bg-blue-600 text-white":"hover:bg-white/10 text-neutral-200"}`}><Icon className="w-4 h-4"/></button>
));

/* Import Classroom Modal */
interface ICP{onClose:()=>void;onInsert:(r:string[][])=>void;profile:UserProfile|null;}
function ImportModal({onClose,onInsert,profile}:ICP){
  const[courses,setCourses]=useState<Course[]>([]);
  const[sel,setSel]=useState("");
  const[cols,setCols]=useState({rollNo:true,name:true,mst1:true,mst2:true,assignment:false,attendance:false,total:true});
  const[loading,setLoading]=useState(false);
  const[lc,setLc]=useState(true);

  useEffect(()=>{
    if(!profile)return;
    // Admin sees ALL courses; teacher sees own; student sees enrolled
    let q;
    if(profile.role==="admin"){
      q=query(collection(db,"courses"));
    } else if(profile.role==="student" && profile.courses?.length){
      q=query(collection(db,"courses"),where(documentId(),"in",profile.courses.slice(0,10)));
    } else {
      q=query(collection(db,"courses"),where("teacherId","==",profile.uid));
    }
    return onSnapshot(q,snap=>{setCourses(snap.docs.map(d=>({id:d.id,...d.data()} as Course)));setLc(false);});
  },[profile]);

  const doInsert=async()=>{
    if(!sel)return; setLoading(true);
    try{
      const ss=await getDocs(query(collection(db,"users"),where("role","==","student")));
      const stud=ss.docs.map(d=>({uid:d.id,...d.data()} as any)).filter((s:any)=>Array.isArray(s.courses)&&s.courses.includes(sel));
      stud.sort((a:any,b:any)=>(a.rollNo||"").localeCompare(b.rollNo||"",undefined,{numeric:true}));
      const gs=await getDocs(query(collection(db,"internalGrades"),where("courseId","==",sel)));
      const gr:Record<string,any>={};gs.docs.forEach(d=>{const g:any={...d.data()};gr[g.studentId]=g;});
      const as2=await getDocs(query(collection(db,"attendance"),where("courseId","==",sel)));
      const ac:Record<string,{p:number,t:number}>={};
      as2.docs.forEach(d=>{const a:any=d.data();if(!ac[a.studentId])ac[a.studentId]={p:0,t:0};ac[a.studentId].t++;if(a.status==="present")ac[a.studentId].p++;});
      const hdr:string[]=[];
      if(cols.rollNo)hdr.push("Roll No");if(cols.name)hdr.push("Name");
      if(cols.mst1)hdr.push("MST-1");if(cols.mst2)hdr.push("MST-2");
      if(cols.assignment)hdr.push("Assignment");if(cols.attendance)hdr.push("Attendance%");if(cols.total)hdr.push("Total");
      const rows:string[][]=[hdr];
      for(const s of stud){
        const g=gr[s.uid]||{};const at=ac[s.uid]||{p:0,t:0};const atp=at.t?Math.round(at.p/at.t*100):0;
        const row:string[]=[];
        if(cols.rollNo)row.push(s.rollNo||s.studentId||"");if(cols.name)row.push(s.name||"");
        if(cols.mst1)row.push(g.msg1!=null?String(g.msg1):"");if(cols.mst2)row.push(g.msg2!=null?String(g.msg2):"");
        if(cols.assignment)row.push(g.assignmentMarks!=null?String(g.assignmentMarks):"");
        if(cols.attendance)row.push(at.t?`${atp}%`:"");if(cols.total)row.push(g.totalInternal!=null?String(g.totalInternal):"");
        rows.push(row);
      }
      onInsert(rows);
    }catch(e){console.error(e);}finally{setLoading(false);}
  };

  const Tog=({f,l}:{f:keyof typeof cols;l:string})=>(
    <label className="flex items-center gap-2 cursor-pointer" onClick={()=>setCols(c=>({...c,[f]:!c[f]}))}>
      <div className={`w-9 h-5 rounded-full relative transition-colors ${cols[f]?"bg-blue-500":"bg-neutral-600"}`}>
        <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${cols[f]?"translate-x-4":"translate-x-0.5"}`}/>
      </div>
      <span className="text-sm text-neutral-300">{l}</span>
    </label>
  );

  return(
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
      <div className="bg-[#252535] rounded-2xl shadow-2xl w-full max-w-md border border-white/10">
        <div className="flex items-center justify-between p-4 border-b border-white/10">
          <div className="flex items-center gap-2"><Database className="w-5 h-5 text-blue-400"/><span className="font-bold text-white">Import from Classroom</span></div>
          <button onClick={onClose}><X className="w-5 h-5 text-neutral-400 hover:text-white"/></button>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <p className="text-xs text-neutral-400 font-semibold uppercase tracking-wide mb-1">Select Class</p>
            {lc?<p className="text-neutral-500 text-sm">Loading...</p>:(
              <select className="w-full h-10 px-3 rounded-xl bg-[#1e1e2e] border border-white/10 text-white text-sm" value={sel} onChange={e=>setSel(e.target.value)}>
                <option value="">-- Choose a classroom --</option>
                {courses.map(c=><option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
              </select>
            )}
          </div>
          <div>
            <p className="text-xs text-neutral-400 font-semibold uppercase tracking-wide mb-2">Select Columns</p>
            <div className="space-y-2.5 pl-1">
              <Tog f="rollNo" l="Roll No / Student ID"/>
              <Tog f="name" l="Student Name"/>
              <Tog f="mst1" l="MST-1 Marks"/>
              <Tog f="mst2" l="MST-2 Marks"/>
              <Tog f="assignment" l="Assignment Marks"/>
              <Tog f="attendance" l="Attendance %"/>
              <Tog f="total" l="Total Internal Marks"/>
            </div>
          </div>
          <p className="text-[11px] text-neutral-500">Data will be inserted starting from your currently selected cell ({CL(0)}{1}).</p>
        </div>
        <div className="flex gap-2 p-4 border-t border-white/10">
          <button onClick={onClose} className="flex-1 h-9 rounded-xl border border-white/10 text-neutral-300 text-sm hover:bg-white/5">Cancel</button>
          <button onClick={doInsert} disabled={!sel||loading}
            className="flex-1 h-9 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-2">
            {loading?<Loader2 className="w-4 h-4 animate-spin"/>:<Check className="w-4 h-4"/>}
            {loading?"Importing...":"Insert into Sheet"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* Main component */
export default function ExcelEditor({profile}:{profile:UserProfile|null}){
  const LS_KEY = `edusync_excel_sheets_${profile?.uid || 'guest'}`;
  const LS_ID_KEY = `edusync_excel_active_${profile?.uid || 'guest'}`;

  const[sheets,setSheets]=useState<SD[]>(()=>{
    try{
      const saved=localStorage.getItem(LS_KEY);
      if(saved){const parsed=JSON.parse(saved);if(Array.isArray(parsed)&&parsed.length>0)return parsed;}
    }catch{}
    return [mk("s1","Sheet1")];
  });
  const[activeId,setActiveId]=useState(()=>{
    try{
      const saved=localStorage.getItem(LS_ID_KEY);
      if(saved)return saved;
    }catch{}
    return "s1";
  });
  const[sel,setSel]=useState<Sel>({r1:0,c1:0,r2:0,c2:0});
  const[editing,setEditing]=useState<{r:number;c:number}|null>(null);
  const[editVal,setEditVal]=useState("");
  const[history,setHistory]=useState<SD[][]>([]);
  const[future,setFuture]=useState<SD[][]>([]);
  const[dragCol,setDragCol]=useState<{ci:number;startX:number;startW:number}|null>(null);
  const[sheetRename,setSheetRename]=useState<string|null>(null);
  const[renameVal,setRenameVal]=useState("");
  const[showImport,setShowImport]=useState(false);
  const inputRef=useRef<HTMLInputElement>(null);
  const fileRef=useRef<HTMLInputElement>(null);
  const containerRef=useRef<HTMLDivElement>(null);
  // Cell drag-select state (refs avoid re-render on every mousemove)
  const selDragging=useRef(false);
  const selOrigin=useRef<{r:number;c:number}>({r:0,c:0});
  const sheet=sheets.find(s=>s.id===activeId)!;

  const saveHist=useCallback((c:SD[])=>{setHistory(h=>[...h.slice(-49),c]);setFuture([]);},[]);
  const updSheet=useCallback((fn:(s:SD)=>SD)=>{setSheets(p=>{const n=p.map(s=>s.id===activeId?fn(s):s);saveHist(p);return n;});},[activeId,saveHist]);
  const undo=useCallback(()=>{if(!history.length)return;setFuture(f=>[sheets,...f]);setHistory(h=>h.slice(0,-1));setSheets(history[history.length-1]);},[history,sheets]);
  const redo=useCallback(()=>{if(!future.length)return;setHistory(h=>[...h,sheets]);setFuture(f=>f.slice(1));setSheets(future[0]);},[future,sheets]);

  // Persist sheets to localStorage whenever they change
  useEffect(()=>{
    try{
      localStorage.setItem(LS_KEY,JSON.stringify(sheets));
      localStorage.setItem(LS_ID_KEY,activeId);
    }catch{}
  },[sheets,activeId,LS_KEY,LS_ID_KEY]);

  const raw=(r:number,c:number)=>sheet.cells[K(r,c)]??"";
  const disp=(r:number,c:number)=>{const v=sheet.cells[K(r,c)]??"";return v.startsWith("=")?evalF(v.slice(1),sheet.cells):v;};
  const gStyle=(r:number,c:number):CS=>sheet.styles[K(r,c)]??{};
  const getMerge=(r:number,c:number)=>sheet.merges.find(m=>r>=m.r1&&r<=m.r2&&c>=m.c1&&c<=m.c2)??null;
  const isShadow=(r:number,c:number)=>{const m=getMerge(r,c);return m?!(m.r1===r&&m.c1===c):false;};
  const getSpan=(r:number,c:number)=>{const m=getMerge(r,c);if(!m||!(m.r1===r&&m.c1===c))return{colSpan:1,rowSpan:1};return{colSpan:m.c2-m.c1+1,rowSpan:m.r2-m.r1+1};};
  const isSel=(r:number,c:number)=>{const r1=Math.min(sel.r1,sel.r2),r2=Math.max(sel.r1,sel.r2),c1=Math.min(sel.c1,sel.c2),c2=Math.max(sel.c1,sel.c2);return r>=r1&&r<=r2&&c>=c1&&c<=c2;};
  const isMulti=sel.r1!==sel.r2||sel.c1!==sel.c2;
  const sStyle=gStyle(sel.r1,sel.c1);
  const slbl=`${CL(sel.c1)}${sel.r1+1}`;

  const commitEdit=useCallback(()=>{if(!editing)return;const{r,c}=editing;updSheet(s=>({...s,cells:{...s.cells,[K(r,c)]:editVal}}));setEditing(null);},[editing,editVal,updSheet]);
  const cancelEdit=()=>{setEditing(null);setEditVal("");};
  const togStyle=(p:keyof CS,v?:any)=>{updSheet(s=>{const st={...s.styles};for(let r=Math.min(sel.r1,sel.r2);r<=Math.max(sel.r1,sel.r2);r++)for(let c=Math.min(sel.c1,sel.c2);c<=Math.max(sel.c1,sel.c2);c++){const k=K(r,c);const cur=st[k]??{};st[k]={...cur,[p]:v!==undefined?v:!cur[p as keyof CS]};}return{...s,styles:st};});};
  const hasMerge=()=>{const r1=Math.min(sel.r1,sel.r2),r2=Math.max(sel.r1,sel.r2),c1=Math.min(sel.c1,sel.c2),c2=Math.max(sel.c1,sel.c2);return sheet.merges.some(m=>m.r1<=r2&&m.r2>=r1&&m.c1<=c2&&m.c2>=c1);};
  const doMerge=()=>{
    const r1=Math.min(sel.r1,sel.r2),r2=Math.max(sel.r1,sel.r2),c1=Math.min(sel.c1,sel.c2),c2=Math.max(sel.c1,sel.c2);
    if(r1===r2&&c1===c2)return;
    updSheet(s=>{
      const ms=s.merges.filter(m=>!(m.r1<=r2&&m.r2>=r1&&m.c1<=c2&&m.c2>=c1));
      const cells={...s.cells};
      for(let r=r1;r<=r2;r++)for(let c=c1;c<=c2;c++)if(r!==r1||c!==c1)delete cells[K(r,c)];
      return{...s,merges:[...ms,{r1,c1,r2,c2}],cells};
    });
  };
  const doUnmerge=()=>{const r1=Math.min(sel.r1,sel.r2),r2=Math.max(sel.r1,sel.r2),c1=Math.min(sel.c1,sel.c2),c2=Math.max(sel.c1,sel.c2);updSheet(s=>({...s,merges:s.merges.filter(m=>!(m.r1<=r2&&m.r2>=r1&&m.c1<=c2&&m.c2>=c1))}));};
  const addRow=()=>updSheet(s=>({...s,rowCount:s.rowCount+1}));
  const addCol=()=>updSheet(s=>({...s,colCount:s.colCount+1,colWidths:[...s.colWidths,DW]}));

  const onResizeStart=(e:React.MouseEvent,ci:number)=>{e.preventDefault();e.stopPropagation();setDragCol({ci,startX:e.clientX,startW:sheet.colWidths[ci]});};
  // Column resize drag
  useEffect(()=>{
    if(!dragCol)return;
    const mv=(e:MouseEvent)=>{const w=Math.max(30,dragCol.startW+(e.clientX-dragCol.startX));setSheets(p=>p.map(s=>{if(s.id!==activeId)return s;const cw=[...s.colWidths];cw[dragCol.ci]=w;return{...s,colWidths:cw};}));};
    const up=()=>setDragCol(null);
    window.addEventListener("mousemove",mv);window.addEventListener("mouseup",up);
    return()=>{window.removeEventListener("mousemove",mv);window.removeEventListener("mouseup",up);};
  },[dragCol,activeId]);

  // Global mouseup to stop cell drag-select
  useEffect(()=>{
    const up=()=>{selDragging.current=false;};
    window.addEventListener("mouseup",up);
    return()=>window.removeEventListener("mouseup",up);
  },[]);

  // Cell drag-select handlers
  const onCellMouseDown=(e:React.MouseEvent,ri:number,ci:number)=>{
    if(e.button!==0)return;
    if(editing)commitEdit();
    if(e.shiftKey){
      // Shift+click: extend selection from origin
      setSel({r1:selOrigin.current.r,c1:selOrigin.current.c,r2:ri,c2:ci});
    } else {
      // Start new selection
      selOrigin.current={r:ri,c:ci};
      setSel({r1:ri,c1:ci,r2:ri,c2:ci});
      selDragging.current=true;
    }
    e.preventDefault();
    // Refocus container so keyboard events (arrows, delete, typing) keep working
    containerRef.current?.focus();
  };
  const onCellMouseEnter=(ri:number,ci:number)=>{
    if(!selDragging.current)return;
    // Extend selection during drag
    setSel({r1:selOrigin.current.r,c1:selOrigin.current.c,r2:ri,c2:ci});
  };

  const handleKeyDown=useCallback((e:React.KeyboardEvent)=>{
    if(editing){if(e.key==="Enter"){e.preventDefault();commitEdit();setSel(s=>({r1:s.r1+1,c1:s.c1,r2:s.r1+1,c2:s.c1}));}if(e.key==="Escape")cancelEdit();if(e.key==="Tab"){e.preventDefault();commitEdit();setSel(s=>({r1:s.r1,c1:s.c1+1,r2:s.r1,c2:s.c1+1}));}return;}
    if(e.ctrlKey&&e.key==="z"){undo();return;}if(e.ctrlKey&&e.key==="y"){redo();return;}
    if(e.ctrlKey&&e.key==="b"){togStyle("bold");return;}if(e.ctrlKey&&e.key==="i"){e.preventDefault();togStyle("italic");return;}
    const mv=(dr:number,dc:number)=>setSel(s=>{const r=Math.max(0,Math.min(sheet.rowCount-1,s.r1+dr));const c=Math.max(0,Math.min(sheet.colCount-1,s.c1+dc));return{r1:r,c1:c,r2:r,c2:c};});
    if(e.key==="ArrowUp"){e.preventDefault();mv(-1,0);}if(e.key==="ArrowDown"){e.preventDefault();mv(1,0);}
    if(e.key==="ArrowLeft"){e.preventDefault();mv(0,-1);}if(e.key==="ArrowRight"){e.preventDefault();mv(0,1);}
    if(e.key==="Enter"){setEditing({r:sel.r1,c:sel.c1});setEditVal(raw(sel.r1,sel.c1));setTimeout(()=>inputRef.current?.focus(),10);}
    if(e.key==="Delete"||e.key==="Backspace"){updSheet(s=>{const cells={...s.cells};for(let r=Math.min(sel.r1,sel.r2);r<=Math.max(sel.r1,sel.r2);r++)for(let c=Math.min(sel.c1,sel.c2);c<=Math.max(sel.c1,sel.c2);c++)delete cells[K(r,c)];return{...s,cells};});return;}
    // Typing starts edit — keep existing content and append the new character
    // (pressing Delete clears, but typing a letter does NOT wipe the cell)
    if(e.key.length===1&&!e.ctrlKey&&!e.metaKey){
      const existing=raw(sel.r1,sel.c1);
      setEditing({r:sel.r1,c:sel.c1});
      setEditVal(existing+e.key);
      setTimeout(()=>{
        const inp=inputRef.current;
        if(inp){inp.focus();inp.selectionStart=inp.selectionEnd=inp.value.length;}
      },10);
    }
  },[editing,commitEdit,undo,redo,sel,sheet,updSheet]);

  const exportXLSX=()=>{const wb=XLSX.utils.book_new();sheets.forEach(s=>{const aoa:string[][]=[];for(let r=0;r<s.rowCount;r++){const row:string[]=[];for(let c=0;c<s.colCount;c++){const v=s.cells[K(r,c)]??"";row.push(v.startsWith("=")?evalF(v.slice(1),s.cells):v);}aoa.push(row);}const ws=XLSX.utils.aoa_to_sheet(aoa);ws["!merges"]=s.merges.map(m=>({s:{r:m.r1,c:m.c1},e:{r:m.r2,c:m.c2}}));ws["!cols"]=s.colWidths.map(w=>({wch:Math.round(w/7)}));XLSX.utils.book_append_sheet(wb,ws,s.name);});XLSX.writeFile(wb,"edusync-sheet.xlsx");};
  const importXLSX=(e:React.ChangeEvent<HTMLInputElement>)=>{const f=e.target.files?.[0];if(!f)return;const rd=new FileReader();rd.onload=ev=>{const data=new Uint8Array(ev.target!.result as ArrayBuffer);const wb=XLSX.read(data,{type:"array"});const ns:SD[]=wb.SheetNames.map((name,i)=>{const ws=wb.Sheets[name];const aoa=XLSX.utils.sheet_to_json<string[]>(ws,{header:1})as string[][];const cells:Record<string,string>={};aoa.forEach((row,r)=>row.forEach((v,c)=>{if(v!=null)cells[K(r,c)]=String(v);}));const merges:MR[]=(ws["!merges"]??[]).map((m:any)=>({r1:m.s.r,c1:m.s.c,r2:m.e.r,c2:m.e.c}));const cw=(ws["!cols"]??[]).map((col:any)=>(col?.wch??14)*7);return{id:"i"+i,name,cells,styles:{},merges,colWidths:cw.length?cw:Array(DC).fill(DW),rowCount:Math.max(DR,aoa.length),colCount:Math.max(DC,aoa[0]?.length??0)};});saveHist(sheets);setSheets(ns);setActiveId(ns[0].id);};rd.readAsArrayBuffer(f);e.target.value="";};
  const insertRows=(rows:string[][])=>{updSheet(s=>{const cells={...s.cells};const sr=sel.r1;rows.forEach((row,ri)=>row.forEach((v,ci)=>{if(v)cells[K(sr+ri,ci)]=v;}));const nr=Math.max(s.rowCount,sr+rows.length+5);const nc=Math.max(s.colCount,rows[0]?.length??0);const cw=[...s.colWidths];while(cw.length<nc)cw.push(DW);return{...s,cells,rowCount:nr,colCount:nc,colWidths:cw};});setShowImport(false);};
  const addSheet=()=>{const id="s"+Date.now();const n="Sheet"+(sheets.length+1);setSheets(p=>[...p,mk(id,n)]);setActiveId(id);};
  const delSheet=(id:string)=>{if(sheets.length===1)return;const n=sheets.filter(s=>s.id!==id);setSheets(n);if(activeId===id)setActiveId(n[0].id);};

  return(
    <div ref={containerRef} className="flex flex-col bg-[#1e1e2e] text-white outline-none"
      style={{height:"100vh",userSelect:(dragCol||selDragging.current)?"none":undefined}}
      onKeyDown={handleKeyDown} tabIndex={0}>
      {showImport&&<ImportModal profile={profile} onClose={()=>setShowImport(false)} onInsert={insertRows}/>}
      {/* Toolbar */}
      <div className="flex items-center gap-1 px-3 py-2 bg-[#2a2a3e] border-b border-white/10 flex-wrap">
        <div className="flex items-center gap-2 mr-2"><FileSpreadsheet className="w-5 h-5 text-green-400"/><span className="text-sm font-bold text-green-400">Sheet</span></div>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <TB icon={Undo2} label="Undo (Ctrl+Z)" onClick={undo}/><TB icon={Redo2} label="Redo (Ctrl+Y)" onClick={redo}/>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <TB icon={Bold} label="Bold (Ctrl+B)" active={!!sStyle.bold} onClick={()=>togStyle("bold")}/>
        <TB icon={Italic} label="Italic (Ctrl+I)" active={!!sStyle.italic} onClick={()=>togStyle("italic")}/>
        <TB icon={Underline} label="Underline" active={!!sStyle.underline} onClick={()=>togStyle("underline")}/>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <select className="h-7 px-1 rounded text-xs bg-[#3a3a50] border border-white/10 text-white" value={sStyle.fontSize??13} onChange={e=>togStyle("fontSize",Number(e.target.value))}>
          {[9,10,11,12,13,14,16,18,20,24,28,32].map(s=><option key={s} value={s}>{s}</option>)}
        </select>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <label title="Text Color" className="flex items-center gap-0.5 cursor-pointer"><span className="text-xs text-neutral-300 font-bold w-4">A</span><input type="color" className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0" value={sStyle.color??"#ffffff"} onChange={e=>togStyle("color",e.target.value)}/></label>
        <label title="Fill Color" className="flex items-center gap-0.5 cursor-pointer"><span className="text-[9px] font-bold bg-yellow-400 text-yellow-900 px-1 rounded">BG</span><input type="color" className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0" value={sStyle.bg??"#1e1e2e"} onChange={e=>togStyle("bg",e.target.value)}/></label>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <TB icon={AlignLeft} label="Left" active={!sStyle.align||sStyle.align==="left"} onClick={()=>togStyle("align","left")}/>
        <TB icon={AlignCenter} label="Center" active={sStyle.align==="center"} onClick={()=>togStyle("align","center")}/>
        <TB icon={AlignRight} label="Right" active={sStyle.align==="right"} onClick={()=>togStyle("align","right")}/>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <button onClick={hasMerge()?doUnmerge:doMerge}
          className={`flex items-center gap-1.5 px-2 h-8 rounded text-xs font-semibold border transition-colors ${hasMerge()?"bg-orange-500/20 text-orange-300 border-orange-500/30 hover:bg-orange-500/30":"bg-blue-500/20 text-blue-300 border-blue-500/30 hover:bg-blue-500/30"}`}>
          <Merge className="w-4 h-4"/>{hasMerge()?"Unmerge":"Merge"}
        </button>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <button onClick={addRow} className="flex items-center gap-1 px-2 h-7 rounded text-xs bg-white/5 hover:bg-white/10 text-neutral-300"><Plus className="w-3 h-3"/>Row</button>
        <button onClick={addCol} className="flex items-center gap-1 px-2 h-7 rounded text-xs bg-white/5 hover:bg-white/10 text-neutral-300"><Plus className="w-3 h-3"/>Col</button>
        <div className="w-px h-6 bg-white/20 mx-1"/>
        <button onClick={()=>setShowImport(true)} className="flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/30"><Database className="w-3.5 h-3.5"/>Import Class</button>
        <button onClick={()=>fileRef.current?.click()} className="flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold bg-white/10 hover:bg-white/20 text-white"><Upload className="w-3.5 h-3.5"/>Import .xlsx</button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={importXLSX}/>
        <button onClick={exportXLSX} className="flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold bg-green-500 hover:bg-green-600 text-white"><Download className="w-3.5 h-3.5"/>Export .xlsx</button>
      </div>
      {/* Formula bar */}
      <div className="flex items-center gap-2 px-3 py-1 bg-[#252535] border-b border-white/10">
        <span className="font-mono text-xs text-neutral-400 w-12 shrink-0 text-center bg-[#3a3a50] rounded px-1 py-0.5">{slbl}</span>
        <span className="text-neutral-500 italic text-sm">fx</span>
        <input className="flex-1 h-6 px-2 text-xs bg-transparent border border-white/10 rounded text-white font-mono focus:outline-none focus:border-blue-400"
          value={editing?editVal:raw(sel.r1,sel.c1)} placeholder='Value or =SUM(A1:A10), =A1+B1, =AVERAGE(A1:C1)...'
          onChange={e=>{if(!editing)setEditing({r:sel.r1,c:sel.c1});setEditVal(e.target.value);}}
          onBlur={commitEdit} onKeyDown={e=>{if(e.key==="Enter")commitEdit();if(e.key==="Escape")cancelEdit();}}/>
        {!editing&&raw(sel.r1,sel.c1).startsWith("=")&&<span className="text-xs text-green-400 font-mono shrink-0">{disp(sel.r1,sel.c1)}</span>}
      </div>
      {/* Hints */}
      <div className="px-3 py-0.5 bg-[#1a1a28] border-b border-white/5 text-[10px] text-neutral-600 font-mono">
        =SUM(A1:B5) | =AVERAGE(A1:A10) | =MAX(A1:A10) | =MIN(A1:A10) | =COUNT(A1:A10) | =A1+B1 | =A1*2 &nbsp;•&nbsp; Merge: select range then click Merge
      </div>
      {/* Grid */}
      <div className="flex-1 overflow-auto bg-[#1e1e2e]">
        <table style={{borderCollapse:"collapse",tableLayout:"fixed",minWidth:RHW+sheet.colWidths.reduce((a,b)=>a+b,0)}}>
          <colgroup>
            <col style={{width:RHW,minWidth:RHW}}/>
            {Array.from({length:sheet.colCount},(_,ci)=><col key={ci} style={{width:sheet.colWidths[ci],minWidth:sheet.colWidths[ci]}}/>)}
          </colgroup>
          <thead><tr style={{height:RH}}>
            <th style={{position:"sticky",top:0,left:0,zIndex:50,background:"#2a2a3e",borderRight:"1px solid #3a3a50",borderBottom:"2px solid #3a3a50"}}/>
            {Array.from({length:sheet.colCount},(_,ci)=>(
              <th key={ci} style={{position:"sticky",top:0,zIndex:30,background:isSel(0,ci)?"#2e3d5e":"#2a2a3e",borderRight:"1px solid #3a3a50",borderBottom:"2px solid #3a3a50",fontSize:11,fontWeight:700,color:"#94a3b8",textAlign:"center",cursor:"pointer",padding:0,userSelect:"none",overflow:"hidden"}}
                onClick={()=>setSel({r1:0,c1:ci,r2:sheet.rowCount-1,c2:ci})}>
                <div style={{position:"relative",display:"flex",alignItems:"center",justifyContent:"center",height:"100%",paddingRight:6}}>
                  {CL(ci)}
                  <div style={{position:"absolute",right:0,top:0,bottom:0,width:5,cursor:"col-resize",background:dragCol?.ci===ci?"#60a5fa":"transparent",zIndex:1}} onMouseDown={e=>onResizeStart(e,ci)}/>
                </div>
              </th>
            ))}
          </tr></thead>
          <tbody>
            {Array.from({length:sheet.rowCount},(_,ri)=>(
              <tr key={ri} style={{height:RH}}>
                <td style={{position:"sticky",left:0,zIndex:20,background:isSel(ri,0)?"#2e3d5e":"#2a2a3e",borderRight:"2px solid #3a3a50",borderBottom:"1px solid #252535",fontSize:11,fontWeight:700,color:"#64748b",textAlign:"center",cursor:"pointer",userSelect:"none"}} onClick={()=>setSel({r1:ri,c1:0,r2:ri,c2:sheet.colCount-1})}>{ri+1}</td>
                {Array.from({length:sheet.colCount},(_,ci)=>{
                  if(isShadow(ri,ci))return null;
                  const{colSpan,rowSpan}=getSpan(ri,ci);
                  const isEdit=editing?.r===ri&&editing?.c===ci;
                  const selected=isSel(ri,ci);
                  const isActive=sel.r1===ri&&sel.c1===ci&&!isMulti;
                  const st=gStyle(ri,ci);
                  const rv=raw(ri,ci);
                  const dv=rv.startsWith("=")?evalF(rv.slice(1),sheet.cells):rv;
                  const isF=rv.startsWith("=");
                  return(
                    <td key={ci} colSpan={colSpan} rowSpan={rowSpan}
                      onMouseDown={(e)=>onCellMouseDown(e,ri,ci)}
                      onMouseEnter={()=>onCellMouseEnter(ri,ci)}
                      onDoubleClick={()=>{setEditing({r:ri,c:ci});setEditVal(rv);setTimeout(()=>inputRef.current?.focus(),10);}}
                      style={{border:selected?(isActive?"2px solid #60a5fa":"1px solid #3b82f6"):"1px solid #252535",background:selected?(isActive?"#1e3a5f":"#1a2f50"):(st.bg??"transparent"),padding:0,overflow:"hidden",verticalAlign:"middle",cursor:"cell"}}>
                      {isEdit?(
                        <input ref={inputRef} className="w-full h-full px-1 text-xs font-mono bg-[#1e3a5f] text-white outline-none border-0" style={{fontSize:st.fontSize??13}} value={editVal}
                          onChange={e=>setEditVal(e.target.value)} onBlur={commitEdit}
                          onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();commitEdit();setSel(s=>({r1:s.r1+1,c1:s.c1,r2:s.r1+1,c2:s.c1}));}if(e.key==="Escape")cancelEdit();if(e.key==="Tab"){e.preventDefault();commitEdit();setSel(s=>({r1:s.r1,c1:s.c1+1,r2:s.r1,c2:s.c1+1}));}e.stopPropagation();}}/>
                      ):(
                        <div style={{padding:"0 4px",fontSize:st.fontSize??13,fontWeight:st.bold?700:400,fontStyle:st.italic?"italic":"normal",textDecoration:st.underline?"underline":"none",color:isF?"#86efac":(st.color??"#e2e8f0"),textAlign:st.align??"left",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",height:RH,lineHeight:`${RH}px`}}>
                          {dv}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Sheet tabs */}
      <div className="flex items-center bg-[#252535] border-t border-white/10 px-2 py-1 overflow-x-auto shrink-0">
        {sheets.map(s=>(
          <div key={s.id} className="relative group flex items-center">
            {sheetRename===s.id?(
              <input autoFocus className="px-2 h-7 text-xs bg-[#3a3a50] text-white border border-blue-400 rounded outline-none"
                value={renameVal} onChange={e=>setRenameVal(e.target.value)}
                onBlur={()=>{if(renameVal.trim())setSheets(sh=>sh.map(x=>x.id===s.id?{...x,name:renameVal.trim()}:x));setSheetRename(null);}}
                onKeyDown={e=>{if(e.key==="Enter"||e.key==="Escape")(e.target as HTMLInputElement).blur();}}/>
            ):(
              <button className={`px-4 h-7 text-xs font-semibold rounded-t whitespace-nowrap border-t border-l border-r transition-colors ${s.id===activeId?"bg-[#1e1e2e] text-green-400 border-white/10":"text-neutral-500 hover:text-white hover:bg-white/5 border-transparent"}`}
                onClick={()=>setActiveId(s.id)} onDoubleClick={()=>{setSheetRename(s.id);setRenameVal(s.name);}} title="Double-click to rename">
                {s.name}
              </button>
            )}
            {sheets.length>1&&<button className="absolute right-0 top-0 hidden group-hover:flex items-center justify-center w-4 h-4 rounded-full bg-red-500 text-white text-[9px] translate-x-1 -translate-y-1 z-10" onClick={()=>delSheet(s.id)}>x</button>}
          </div>
        ))}
        <button onClick={addSheet} className="flex items-center justify-center w-7 h-7 ml-1 rounded text-neutral-400 hover:text-white hover:bg-white/10"><Plus className="w-4 h-4"/></button>
      </div>
    </div>
  );
}
