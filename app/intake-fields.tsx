import {useRegistrationLanguage} from './registration-language';
import type {Item} from './components';

export function intakeAnswers(form:FormData,intake?:Item):string[]{
  return (intake?.rules.questions||[]).map((_:string,i:number)=>String(form.get('answer'+i)||'').trim());
}

export function IntakeQuestions({intake,answers=[]}:{intake?:Item;answers?:string[]}){
  const {t}=useRegistrationLanguage();
  if(!intake?.rules.questions.length)return null;
  return <fieldset className="full"><legend>{t("Registration requirements")}</legend>
    {intake.rules.questions.map((q:string,i:number)=><label key={q} className="field"><span>{q}</span>
      <input name={'answer'+i} required maxLength={1000} defaultValue={answers[i]||''}/></label>)}
  </fieldset>;
}
