import { zipSync,strToU8 } from 'fflate';
import type { Section } from './pdf';

const esc=(value:unknown)=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relations='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels='http://schemas.openxmlformats.org/package/2006/relationships';
const ns='http://schemas.openxmlformats.org/package/2006/content-types';
const xml=(body:string)=>strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body);
function column(index:number) {
  let label='';
  for(let place=index+1;place>0;place=Math.floor((place-1)/26))label=String.fromCharCode(65+(place-1)%26)+label;
  return label;
}
export function workbook(groups:Section[]) {
  const sheets=groups.map((g,i)=>({id:i+1,name:g.title.replace(/[\\/?*:[\]]/g,' ').slice(0,31),...g}));
  const files:Record<string,Uint8Array>={
    '[Content_Types].xml':xml(`<Types xmlns="${ns}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      ${sheets.map(s=>`<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels':xml(`<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${relations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml':xml(`<workbook xmlns="${main}" xmlns:r="${relations}"><sheets>${sheets.map(s=>`<sheet name="${esc(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':xml(`<Relationships xmlns="${rels}">${sheets.map(s=>`<Relationship Id="rId${s.id}" Type="${relations}/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join('')}</Relationships>`),
  };
  for(const sheet of sheets){
    const columns=sheet.headers.map((header,i)=>`<col min="${i+1}" max="${i+1}" width="${Math.max(header.length+4,16)}" customWidth="1"/>`).join('');
    const rows=[sheet.headers,...sheet.rows].map((cells,i)=>`<row r="${i+1}">${cells.map((cell,j)=>{
      const address=column(j)+(i+1);
      return typeof cell==='number'&&Number.isFinite(cell)?`<c r="${address}"><v>${cell}</v></c>`:
        `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${esc(cell)}</t></is></c>`;
    }).join('')}</row>`).join('');
    files['xl/worksheets/sheet'+sheet.id+'.xml']=xml(`<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${rows}</sheetData></worksheet>`);
  }
  return Buffer.from(zipSync(files));
}
