import { createHash } from "node:crypto";
import { Problem, requireThat } from "./common.mjs";
import { DOCUMENT_LIMITS, documentAction } from "./portal-documents.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
// Standard PDF Courier uses this published single-byte encoding. Reject unknown
// glyphs instead of replacing a character in a legal document. Uploaded PDFs
// can retain any script, signature, layout or embedded font.
const extended = new Map(Array.from("€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ")
  .map((character,index)=>[character,128+index]));

export function textSnapshot(text) {
  requireThat(typeof text === "string" && text.trim().length && text.length <= 100000,400,"Enter the approved document text.");
  const lines=[];
  for (const source of text.replaceAll("\r\n","\n").replaceAll("\r","\n").split("\n")) {
    let line=[];
    for (const character of source.replaceAll("\t","    ")) {
      const code=character.codePointAt(0);
      const byte=code===0x20b1 ? 129 : (code>=32 && code<=126)||(code>=160 && code<=255) ? code : extended.get(character);
      if (!byte || code<32) throw new Problem(400,"This text includes characters that require an embedded font. Upload an approved PDF to preserve the exact text.");
      line.push(byte);
      if (line.length===86) { lines.push(Buffer.from(line)); line=[]; }
    }
    if (line.length || !source.length || source.replaceAll("\t","    ").length%86) lines.push(Buffer.from(line));
  }
  const pageCount=Math.max(1,Math.ceil(lines.length/54)), objects=[];
  const pesoFont=4+pageCount*2;
  const usesPeso=text.includes("₱");
  function showLine(line){
    if(!line.includes(129))return "<"+line.toString("hex")+"> Tj T*";
    const runs=[];let start=0;
    for(let index=0;index<line.length;index++){
      if(line[index]!==129)continue;
      if(start<index)runs.push("<"+line.subarray(start,index).toString("hex")+"> Tj");
      runs.push("/Peso 10 Tf <01> Tj /F1 10 Tf");start=index+1;
    }
    if(start<line.length)runs.push("<"+line.subarray(start).toString("hex")+"> Tj");
    return runs.join(" ")+" T*";
  }
  const pageIds=Array.from({length:pageCount},(_,i)=>4+2*i);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count "+pageCount+" /Kids ["+pageIds.map(n=>n+" 0 R").join(" ")+"] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  for(let i=0;i<pageCount;i++){
    const content=["BT /F1 10 Tf 13 TL 42 750 Td",
      ...lines.slice(i*54,(i+1)*54).map(showLine),"ET",""].join("\n");
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R "+(usesPeso?"/Peso "+pesoFont+" 0 R ":"")+">> >> /Contents "+(pageIds[i]+1)+" 0 R >>",
      "<< /Length "+Buffer.byteLength(content)+" >>\nstream\n"+content+"endstream");
  }
  if(usesPeso){
    // Use the Philippine peso sign at the same advance as Courier. Its Unicode
    // mapping also preserves the currency sign in accessible text extraction.
    const glyph="600 0 0 0 600 800 d1\nBT /Base 1000 Tf 0 0 Td (P) Tj ET\n28 w 40 360 m 550 360 l 40 445 m 550 445 l S\n";
    const unicode="/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Peso-UCS def /CMapType 2 def\n1 begincodespacerange <01> <01> endcodespacerange\n1 beginbfchar <01> <20B1> endbfchar\nendcmap CMapName currentdict /CMap defineresource pop end end\n";
    objects.push("<< /Type /Font /Subtype /Type3 /FontBBox [0 0 600 800] /FontMatrix [0.001 0 0 0.001 0 0] /Encoding << /Type /Encoding /Differences [1 /peso] >> /FirstChar 1 /LastChar 1 /Widths [600] /CharProcs << /peso "+(pesoFont+1)+" 0 R >> /Resources << /Font << /Base 3 0 R >> >> /ToUnicode "+(pesoFont+2)+" 0 R >>",
      "<< /Length "+Buffer.byteLength(glyph)+" >>\nstream\n"+glyph+"endstream",
      "<< /Length "+Buffer.byteLength(unicode)+" >>\nstream\n"+unicode+"endstream");
  }
  const chunks=[Buffer.from("%PDF-1.7\n")], offsets=[];
  let length=chunks[0].length;
  objects.forEach((object,index)=>{
    offsets.push(length);
    const bytes=Buffer.from((index+1)+" 0 obj\n"+object+"\nendobj\n");chunks.push(bytes);length+=bytes.length;
  });
  chunks.push(Buffer.from("xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n"+
    offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Root 1 0 R /Size "+
    (objects.length+1)+" >>\nstartxref\n"+length+"\n%%EOF\n"));
  return {bytes:Buffer.concat(chunks),sourceHash:sha(Buffer.from(text,"utf8"))};
}

export async function storeOriginal({scope,id,caseId,name,mime,bytes},context) {
  requireThat(context.objectStore,503,"Private document uploads are temporarily unavailable.");
  const started=await documentAction("office.upload.begin",{scope,id,caseId,name,mime,size:bytes.length,sha256:sha(bytes)},context);
  if(started.state==="complete")return started;
  for(let index=0;index<Math.ceil(bytes.length/DOCUMENT_LIMITS.chunkBytes);index++){
    if(started.received?.includes(index))continue;
    const next=bytes.subarray(index*DOCUMENT_LIMITS.chunkBytes,(index+1)*DOCUMENT_LIMITS.chunkBytes);
    await documentAction("office.upload.part",{scope,id,index,base64:next.toString("base64")},context);
  }
  return documentAction("office.upload.complete",{scope,id},context);
}
