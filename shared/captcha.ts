export const captchaProviders = ['turnstile','recaptcha','hcaptcha'] as const;
export type CaptchaProvider = typeof captchaProviders[number];
export const captchaNames = {turnstile:'Cloudflare Turnstile',recaptcha:'Google reCAPTCHA v2 checkbox',hcaptcha:'hCaptcha'};
export type CaptchaConfig = {provider:'off'} | {provider:CaptchaProvider;siteKey:string};
