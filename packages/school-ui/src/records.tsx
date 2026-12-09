'use client';
import type {ReactNode} from 'react';
import {Badge,type BadgeVariant} from '@astryxdesign/core/Badge';
import {Table,TableHeader,TableHeaderCell,TableBody,TableRow} from '@astryxdesign/core/Table';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';

export function StatusBadge({children,tone='neutral'}:{children:ReactNode;tone?:BadgeVariant}){
  return <Badge label={children} variant={tone}/>;
}
export function RecordTable({label,columns,children}:{label:string;columns:string[];children:ReactNode}){
  return <Table aria-label={label}><TableHeader><TableRow>{columns.map(column=><TableHeaderCell key={column}>{column}</TableHeaderCell>)}</TableRow></TableHeader><TableBody>{children}</TableBody></Table>;
}
export function StageCount({label,value,total}:{label:string;value:number;total:number}){
  return <div className="school-stage"><div><span>{label}</span><strong>{value.toLocaleString()}</strong></div><ProgressBar label={label} isLabelHidden value={value} max={Math.max(1,total)} hasValueLabel={false}/></div>;
}
