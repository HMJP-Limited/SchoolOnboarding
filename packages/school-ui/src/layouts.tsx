import type {ReactNode} from 'react';

export function SplitSignIn({brand,image,lang,children}:{brand:ReactNode;image:string;lang:string;children:ReactNode}){
  return <main className="campus-auth" lang={lang}><div className="campus-photo" style={{backgroundImage:'linear-gradient(160deg,#07160db5,transparent 48%),url('+JSON.stringify(image)+')'}}>{brand}</div><section className="campus-form">{children}</section></main>;
}
export function WorkItem({children,properties,propertiesLabel}:{children:ReactNode;properties:ReactNode;propertiesLabel:string}){
  return <div className="school-work-item"><div>{children}</div><aside aria-label={propertiesLabel}>{properties}</aside></div>;
}
