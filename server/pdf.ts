import { readFile } from 'node:fs/promises';
import { PDFDocument, rgb, type PDFPage, type PDFFont, type PDFImage } from 'pdf-lib';
import qrcode from 'qrcode-generator';
import fontkit from '@pdf-lib/fontkit';
import { readAttachment } from './files';
const fontBytes=()=>readFile(new URL('./assets/DejaVuSans.ttf',import.meta.url));

export type Section={title:string;headers:string[];rows:(string|number|null)[][]};
type Branding={verificationUrl?:string;identifiers?:string;name?:string;accent?:string;logoKey?:string;logoType?:string};
function text(value:unknown){return String(value ?? '—').replace(/[\u0000-\u001f\u007f]/g,' ');}
function wrap(value:string,font:PDFFont,width:number,size:number) {
  const lines:string[]=[];let line='';
  for(const word of value.split(/\s+/)){
    if(font.widthOfTextAtSize(line+(line?' ':'')+word,size)<=width){line+=(line?' ':'')+word;continue;}
    if(line){lines.push(line);line='';}
    for(const character of word) {
      if(line&&font.widthOfTextAtSize(line+character,size)>width){lines.push(line);line='';}
      line+=character;
    }
  }
  lines.push(line);
  return lines;
}
export async function pdfDocument(title:string,subtitle:string,sections:Section[],brand:Branding={}) {
  const pdf=await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer('SchoolOps');
  pdf.registerFontkit(fontkit);
  const font=await pdf.embedFont(await fontBytes(),{subset:true});
  const accent=/^#[a-f\d]{6}$/i.test(brand.accent||'')?brand.accent!:'#185b4e';
  const primary=rgb(...[1,3,5].map(i=>Number.parseInt(accent.slice(i,i+2),16)/255) as [number,number,number]);
  const ink=rgb(.13,.22,.19),muted=rgb(.34,.42,.39),pale=rgb(.94,.96,.95);
  let page!:PDFPage;
  let y=0;
  const pageWidth=595.28;
  const width=pageWidth-88;
  let logo:PDFImage|undefined;
  if(brand.logoKey){
    try{const bytes=await readAttachment(brand.logoKey); logo=brand.logoType==='image/jpeg'?await pdf.embedJpg(bytes):await pdf.embedPng(bytes);}catch{/* Use the saved wordmark if the logo is unavailable. */}
  }
  const line=(value:string,x:number,pos:number,size:number,color=ink)=>page.drawText(text(value),{x,y:pos,size,font,color});
  const newPage=()=>{
    page=pdf.addPage([pageWidth,841.89]);y=788;
    if(logo){
      const scale=Math.min(145/logo.width,28/logo.height);
      page.drawImage(logo,{x:44,y:y-4,width:logo.width*scale,height:logo.height*scale});
    }else line(brand.name||'SchoolOps',44,y,13,primary);
    page.drawRectangle({x:0,y:836,width:pageWidth,height:6,color:primary});
    y-=18;
    if(brand.identifiers)for(const part of wrap(brand.identifiers,font,width,8.5)){line(part,44,y,8.5,muted);y-=12;}
    y-=22;
    for(const part of wrap(title,font,width,22)){line(part,44,y,22);y-=24;}
    for(const part of wrap(subtitle,font,width,9)){line(part,44,y,9,muted);y-=13;}
    y-=12;
  };
  newPage();
  for(const group of sections){
    const colWidth=width/Math.max(1,group.headers.length);
    const groupHeading=()=>{
      line(group.title,44,y,12,primary);y-=15;
      const headings=group.headers.map(name=>wrap(name,font,colWidth-14,8.4));
      const height=Math.max(...headings.map(parts=>parts.length),1)*11+8;
      page.drawRectangle({x:44,y:y-height+5,width,height,color:pale});
      headings.forEach((parts,i)=>parts.forEach((value,j)=>line(value,51+i*colWidth,y-7-j*11,8.4,muted)));
      y-=height;
    };
    if(y<120)newPage();
    groupHeading();
    for(const row of group.rows){
      const cells=row.map(value=>wrap(text(value),font,colWidth-14,8.6));
      const total=Math.max(...cells.map(cell=>cell.length),1);
      let offset=0;
      while(offset<total){
        if(y<70){newPage();groupHeading();}
        const lines=Math.min(total-offset,Math.max(1,Math.floor((y-60)/11)));
        cells.forEach((parts,i)=>parts.slice(offset,offset+lines).forEach((value,j)=>line(value,51+i*colWidth,y-7-j*11,8.6)));
        y-=lines*11+5;
        page.drawLine({start:{x:44,y:y+3},end:{x:pageWidth-44,y:y+3},thickness:.4,color:pale});
        offset+=lines;
      }
    }
    if(!group.rows.length){line('No records',51,y-10,8.6,muted);y-=18;}
    y-=15;
  }
  if(brand.verificationUrl){
    const code=qrcode(0,'M');
    code.addData(brand.verificationUrl,'Byte');
    code.make();
    const count=code.getModuleCount(),unit=2,side=(count+8)*unit;
    if(y-side<52)newPage();
    const bottom=y-side;
    page.drawRectangle({x:44,y:bottom,width:side,height:side,color:rgb(1,1,1)});
    for(let r=0;r<count;r++)for(let c=0;c<count;c++)if(code.isDark(r,c))
      page.drawRectangle({x:44+(4+c)*unit,y:bottom+(count+3-r)*unit,width:unit,height:unit,color:rgb(0,0,0)});
    const x=60+side;
    line('Verify this invoice',x,y-26,13,primary);
    line('Scan to check the invoice number, status and balance.',x,y-45,9);
    line(new URL(brand.verificationUrl).host,x,y-62,8.5,muted);
  }
  const pages=pdf.getPages();
  pages.forEach((p,i)=>p.drawText(String(i+1)+' / '+pages.length,{x:pageWidth-84,y:32,size:8,font,color:muted}));
  return Buffer.from(await pdf.save());
}
