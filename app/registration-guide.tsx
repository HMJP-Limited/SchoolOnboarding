'use client';
import Link from 'next/link';
import {PublicShell} from './public-shell';
import {useRegistrationLanguage} from './registration-language';

const steps=[
  ['Request access','Demander un accès','Choose the country of registration and enter your institution’s legal name and work email. Open the private receipt and confirm your email. Keep the case reference to recover your link.','Sélectionnez le pays d’enregistrement et saisissez le nom officiel et l’adresse professionnelle. Ouvrez le reçu privé et confirmez votre adresse. Conservez la référence du dossier pour obtenir un nouveau lien.'],
  ['Verify the institution','Vérifier l’établissement','In Verification, enter the issuing authority and official registration or accreditation number. The reviewer checks the register and the authority of your representative. Read and answer questions under Messages.','Dans Vérification, indiquez l’autorité et le numéro officiel d’enregistrement ou d’accréditation. L’agent vérifie le registre et le mandat de votre représentant. Consultez les questions et répondez dans Messages.'],
  ['Work with colleagues','Collaborer','Invite named preparers, uploaders or authorizers in Collaborators. Each person receives a private link. A confirmed authorizer can take over the case. Use School network to request another institution and reuse a named document.','Invitez vos collègues dans Collaborateurs et attribuez la préparation, le dépôt de pièces ou l’autorisation. Chacun reçoit un lien privé. Un signataire confirmé peut reprendre le dossier. Dans Réseau scolaire, demandez un autre établissement ou réutilisez un justificatif.'],
  ['Submit the application','Déposer la demande','Redeem the invitation, choose the education system and campuses, attach the required documents, and read the agreements. If interrupted, select the same file to resume. Confirm the application email and mobile number. Download your acceptance receipt from the workspace.','Utilisez l’invitation, choisissez le système éducatif et les campus, joignez les pièces requises et lisez les accords. En cas d’interruption, sélectionnez le même fichier pour reprendre. Confirmez l’adresse et le numéro de téléphone. Téléchargez votre reçu dans l’espace privé.'],
  ['After approval','Après approbation','Accept the school portal invitation. Track activation and SIS provisioning under School platform. The launch link appears when your country and education system have a ready SIS and the subscription permits access.','Acceptez l’invitation au portail. Suivez l’activation et la préparation du SIS dans Plateforme scolaire. Le lien apparaît lorsque le SIS de votre pays et de votre secteur est prêt et que votre abonnement permet l’accès.']
];
export function RegistrationGuide(){
  const fr=useRegistrationLanguage().lang==='fr';
  return <PublicShell title={fr?'Guide d’inscription':'Registration guide'}><article className="apply-box admin-stack"><h1>{fr?'Inscrire votre établissement':'Register your institution'}</h1>{steps.map(s=><section key={s[0]}><h2>{s[fr?1:0]}</h2><p>{s[fr?3:2]}</p></section>)}<Link href="/apply">{fr?'Commencer l’inscription':'Start registration'}</Link></article></PublicShell>;
}
