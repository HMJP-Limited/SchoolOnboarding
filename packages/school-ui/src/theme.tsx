'use client';
import type {CSSProperties,ReactNode} from 'react';
import {Theme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

export type ColorMode = 'system' | 'light' | 'dark';
export interface SchoolAppearance {accent?:string; mode?:ColorMode;font?:string}

export function SchoolTheme({accent,mode='system',font='sans',children}:SchoolAppearance & {children:ReactNode}){
  const style:CSSProperties = {'--school-accent':accent,'--color-accent':accent,'--teal':accent} as CSSProperties;
  return <Theme theme={neutralTheme} mode={mode}><div className="school-theme" data-school-font={font} style={style}>{children}</div></Theme>;
}

export function SchoolMark({name,light,dark}:{name:string;light?:string;dark?:string}){
  if(!light&&!dark)return <strong>{name}</strong>;
  return <span className="school-mark" role="img" aria-label={name}><img className="school-mark-day" src={light||dark} alt=""/><img className="school-mark-night" src={dark||light} alt=""/></span>;
}
