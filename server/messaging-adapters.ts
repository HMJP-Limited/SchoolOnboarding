import {deliveryEndpoint,messagePayload} from './custom-messaging';
import nodemailer from 'nodemailer';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import type { Row } from './db';

export const emailDrivers=['smtp','postmark','aws_ses','brevo','google','sendgrid','resend','mailgun','custom_http'] as const;
export const textDrivers=['twilio','termii','africastalking','aws_sns','vonage','custom_http'] as const;
export const whatsappDrivers=['meta_whatsapp','twilio_whatsapp','custom_http'] as const;
export const communicationDrivers=[...emailDrivers,...textDrivers,...whatsappDrivers] as const;
export const awsDrivers=['aws_ses','aws_sns'];
type Message={to:string;subject:string;body:string;html:string;replyTo?:string};
function required(value:unknown,label:string) {
  if(typeof value!=='string'||!value)throw new Error(label+' is missing from the provider response.');
  return value;
}
function structured(value:string|undefined):{secret:string;extra?:string} {
  if(!value)throw new Error('Provider credentials are missing.');
  let parsed:Record<string,unknown>;
  try{parsed=JSON.parse(value);}catch{throw new Error('This provider requires structured credentials.');}
  return {secret:required(parsed.secret,'Primary credential'),extra:typeof parsed.extra==='string'?parsed.extra:undefined};
}
export function credentialBundle(driver:string,secret:string,extra:string) {
  if(![...awsDrivers,'google'].includes(driver))return secret;
  return JSON.stringify({secret,extra:extra||undefined});
}
async function request(url:string,headers:Record<string,string>,body:object|URLSearchParams){
  const form=body instanceof URLSearchParams;
  const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12_000),
    headers:{'content-type':form?'application/x-www-form-urlencoded':'application/json',...headers},body:form?body:JSON.stringify(body)});
  if(!response.ok)throw new Error('Provider rejected delivery.');
  return response;
}
async function data(response:Response) {
  return response.json() as Promise<any>;
}
const bearer=(secret:string)=>({authorization:'Bearer '+secret});
const basic=(user:string,secret:string)=>({authorization:'Basic '+Buffer.from(user+':'+secret).toString('base64')});
function displaySender(config:Row) {
  return config.senderName?config.senderName.replace(/[<>\r\n]/g,'')+' <'+config.sender+'>':config.sender;
}
function awsOptions(config:Row,secret:string|undefined) {
  const pair=secret?structured(secret):null;
  return {region:config.region,maxAttempts:1,...(pair?{credentials:{accessKeyId:config.account,secretAccessKey:pair.secret,sessionToken:pair.extra}}:{})};
}
export async function deliverWithAdapter(provider:Row,secret:string|undefined,message:Message) {
  const c=provider.config;
  const driver=provider.driver;
  if(!secret&&!awsDrivers.includes(driver))throw new Error('Provider credentials are unavailable.');
  const key=secret||'';
  switch(driver){
    case 'custom_http':{
      const headers=c.headerMode==='bearer'?bearer(key):{[c.headerMode]:key};
      const payload=messagePayload(c.bodyTemplate,{...message,replyTo:message.replyTo||'',sender:c.sender});
      const response=await request(deliveryEndpoint(c.endpoint),headers,payload);
      // A successful response can be empty. Retrying would send a duplicate.
      const headerId=response.headers.get('x-message-id');
      if(headerId||!c.responseIdPath)return headerId;
      try{
        let value:unknown=await response.json();
        for(const part of c.responseIdPath.split('.')){
          if(!value||typeof value!=='object'||!Object.hasOwn(value,part))return null;
          value=(value as Record<string,unknown>)[part];
        }
        return typeof value==='string'||typeof value==='number'?String(value).slice(0,256)||null:null;
      }catch{return null;}
    }
    case 'meta_whatsapp':{
      const result=await data(await request('https://graph.facebook.com/'+c.graphVersion+'/'+c.account+'/messages',bearer(key),{
        messaging_product:'whatsapp',to:message.to.replace(/^\+/,''),type:'template',template:{name:c.templateName,
          language:{code:c.language},components:[{type:'body',parameters:[{type:'text',text:message.body}]}]}}));
      return required(result.messages?.[0]?.id,'WhatsApp message ID');
    }
    case 'twilio_whatsapp':{
      const result=await data(await request('https://api.twilio.com/2010-04-01/Accounts/'+c.account+'/Messages.json',basic(c.account,key),
        new URLSearchParams({From:'whatsapp:'+c.sender,To:'whatsapp:'+message.to,ContentSid:c.templateName,
          ContentVariables:JSON.stringify({'1':message.body}),StatusCallback:(process.env.PUBLIC_URL||'http://localhost:3000')+'/api/v1/communications/webhook/'+provider.id})));
      return required(result.sid,'Twilio WhatsApp message SID');
    }
    case 'smtp':{
      const url=new URL(key);
      if(!['smtp:','smtps:'].includes(url.protocol))throw new Error('Set an SMTP or SMTPS connection URL.');
      for(const [name,value] of Object.entries({connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000}))url.searchParams.set(name,String(value));
      const smtp=nodemailer.createTransport(url.toString());
      return required((await smtp.sendMail({from:displaySender(c),to:message.to,subject:message.subject,text:message.body,html:message.html,replyTo:message.replyTo})).messageId,'SMTP message ID');
    }
    case 'google':{
      const oauth=structured(secret);
      if(!oauth.extra)throw new Error('A Google OAuth refresh token is required.');
      const smtp=nodemailer.createTransport({service:'gmail',connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,
        auth:{type:'OAuth2',user:c.sender,clientId:c.account,clientSecret:oauth.secret,refreshToken:oauth.extra}});
      return required((await smtp.sendMail({from:displaySender(c),to:message.to,subject:message.subject,text:message.body,html:message.html,replyTo:message.replyTo})).messageId,'Google message ID');
    }
    case 'postmark':{
      const result=await data(await request('https://api.postmarkapp.com/email',{'X-Postmark-Server-Token':key},{
        From:displaySender(c),To:message.to,Subject:message.subject,TextBody:message.body,HtmlBody:message.html,
        ReplyTo:message.replyTo,MessageStream:c.configurationSet||undefined}));
      if(result.ErrorCode!==0)throw new Error('Postmark rejected delivery.');
      return required(result.MessageID,'Postmark message ID');
    }
    case 'brevo':{
      const result=await data(await request('https://api.brevo.com/v3/smtp/email',{'api-key':key},{
        sender:{email:c.sender,name:c.senderName||undefined},to:[{email:message.to}],subject:message.subject,
        textContent:message.body,htmlContent:message.html,replyTo:message.replyTo?{email:message.replyTo}:undefined}));
      return required(result.messageId,'Brevo message ID');
    }
    case 'sendgrid':{
      const response=await request('https://api.sendgrid.com/v3/mail/send',bearer(key),{
        personalizations:[{to:[{email:message.to}]}],from:{email:c.sender,name:c.senderName||undefined},subject:message.subject,
        reply_to:message.replyTo?{email:message.replyTo}:undefined,content:[{type:'text/plain',value:message.body},{type:'text/html',value:message.html}]});
      return required(response.headers.get('x-message-id'),'SendGrid message ID');
    }
    case 'resend':{
      const result=await data(await request('https://api.resend.com/emails',bearer(key),{
        from:displaySender(c),to:[message.to],subject:message.subject,text:message.body,html:message.html,reply_to:message.replyTo}));
      return required(result.id,'Resend message ID');
    }
    case 'mailgun':{
      const origin=c.apiRegion==='eu'?'https://api.eu.mailgun.net':'https://api.mailgun.net';
      const body=new URLSearchParams({from:displaySender(c),to:message.to,subject:message.subject,text:message.body,html:message.html});
      if(message.replyTo)body.set('h:Reply-To',message.replyTo);
      const result=await data(await request(origin+'/v3/'+encodeURIComponent(c.account)+'/messages',basic('api',key),body));
      return required(result.id,'Mailgun message ID');
    }
    case 'aws_ses':{
      const client=new SESv2Client(awsOptions(c,secret));
      try{
        const result=await client.send(new SendEmailCommand({FromEmailAddress:displaySender(c),Destination:{ToAddresses:[message.to]},
          ReplyToAddresses:message.replyTo?[message.replyTo]:undefined,ConfigurationSetName:c.configurationSet||undefined,
          Content:{Simple:{Subject:{Data:message.subject,Charset:'UTF-8'},Body:{Text:{Data:message.body,Charset:'UTF-8'},Html:{Data:message.html,Charset:'UTF-8'}}}}},
        ),{abortSignal:AbortSignal.timeout(12000)});
        return required(result.MessageId,'Amazon SES message ID');
      }finally{client.destroy();}
    }
    case 'twilio':{
      const result=await data(await request('https://api.twilio.com/2010-04-01/Accounts/'+c.account+'/Messages.json',basic(c.account,key),
        new URLSearchParams({From:c.sender,To:message.to,Body:message.body,StatusCallback:(process.env.PUBLIC_URL||'http://localhost:3000')+'/api/v1/communications/webhook/'+provider.id})));
      return required(result.sid,'Twilio message SID');
    }
    case 'termii':{
      const origin=c.apiRegion==='ng'?'https://api.ng.termii.com':'https://v3.api.termii.com';
      const result=await data(await request(origin+'/api/sms/send',{},{
        api_key:key,to:message.to.replace(/^\+/,''),from:c.sender,sms:message.body,type:'plain',channel:c.textChannel||'generic'}));
      return required(result.message_id,'Termii message ID');
    }
    case 'africastalking':{
      const origin=provider.mode==='test'?'https://api.sandbox.africastalking.com':'https://api.africastalking.com';
      const body=new URLSearchParams({username:c.account,to:message.to,message:message.body});
      if(c.sender)body.set('from',c.sender);
      const result=await data(await request(origin+'/version1/messaging',{apiKey:key,accept:'application/json'},body));
      const recipient=result.SMSMessageData?.Recipients?.[0];
      if(!recipient||Number(recipient.statusCode)<100||Number(recipient.statusCode)>102)throw new Error("Africa's Talking rejected delivery.");
      return required(recipient.messageId,"Africa's Talking message ID");
    }
    case 'aws_sns':{
      const client=new SNSClient(awsOptions(c,secret));
      try{
        const attributes:Record<string,{DataType:string;StringValue:string}>={'AWS.SNS.SMS.SMSType':{DataType:'String',StringValue:'Transactional'}};
        if(c.sender)attributes['AWS.SNS.SMS.SenderID']={DataType:'String',StringValue:c.sender};
        const result=await client.send(new PublishCommand({PhoneNumber:message.to,Message:message.body,MessageAttributes:attributes}),{abortSignal:AbortSignal.timeout(12000)});
        return required(result.MessageId,'Amazon SNS message ID');
      }finally{client.destroy();}
    }
    case 'vonage':{
      const response=await data(await request('https://rest.nexmo.com/sms/json',{},new URLSearchParams({
        api_key:c.account,api_secret:key,from:c.sender,to:message.to.replace(/^\+/,''),text:message.body,type:'unicode'})));
      const result=response.messages?.[0];
      if(result?.status!=='0')throw new Error('Vonage rejected delivery.');
      return required(result['message-id'],'Vonage message ID');
    }
    default:throw new Error('Provider adapter is unavailable.');
  }
}
