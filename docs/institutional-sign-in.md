# Google and Microsoft sign-in

Keycloak authenticates the person. SchoolOps grants access through the person's existing memberships or a valid invitation addressed to their verified email. Approval, mobile verification, school status and module entitlements continue to govern onboarding and module access.

## Register the provider applications

Use a separate client registration for staging and production. In Google Cloud, configure the consent screen and a Web application OAuth client with the Keycloak callback as an authorized redirect URI. Use an external audience if you serve multiple Workspace organizations or Gmail users. During Google's testing period, add your test users.

In Microsoft Entra, create a Web app registration. For the shared Microsoft button, choose **Accounts in any organizational directory**. For a dedicated tenant, a single-tenant registration is sufficient. Grant delegated Microsoft Graph **User.Read** and obtain administrator consent where the institution requires it. Create a client secret and keep its expiry in your credential rotation records.

Register the exact callback for each alias, for example:

```text
https://identity.example.com/realms/schoolops/broker/google/endpoint
https://identity.example.com/realms/schoolops/broker/microsoft/endpoint
https://identity.example.com/realms/schoolops/broker/google-company.example/endpoint
https://identity.example.com/realms/schoolops/broker/microsoft-01234567-89ab-4def-a123-123456789012/endpoint
```

## Configure the connections

Build a policy with the providers you operate. An organization-specific alias consists of the provider name, a hyphen and the lower-case Workspace domain or Entra tenant UUID. A generic Google connection accepts Gmail and Workspace accounts. Generic Microsoft uses the organizations endpoint. A dedicated Google connection validates the hosted domain. A dedicated Microsoft connection uses the specified Entra directory, including guests that directory admits.

```json
{
  "providers": [
    {"provider":"google"},
    {"provider":"microsoft"},
    {"provider":"google","organization":"company.example","label":"Company Google Workspace"},
    {"provider":"microsoft","organization":"01234567-89ab-4def-a123-123456789012","label":"University Microsoft 365"}
  ],
  "staff":["google-company.example"],
  "schools":{"replace-with-school-tenant-id":["microsoft-01234567-89ab-4def-a123-123456789012"]}
}
```

Use the SchoolOps tenant ID as the school key. A school with a policy requires a listed connection on every authenticated request. Unlisted schools accept configured connections and the existing portal sign-in method. A staff list requires an approved corporate connection, including for company owners and administrative MCP sessions. With the staff list omitted, existing local staff sign-in continues and brokered logins can only use school memberships. Before enforcing a staff list, link and test a company owner's account in staging and retain independent access to the Keycloak administration console.

## Provision Keycloak

The provisioning command works on new and existing realms. Run it from the release checkout with Node and installed project dependencies, or in the built API image. Supply the following through your protected deployment environment:

| Variable | Value |
| --- | --- |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID` | Realm issuer URL and portal client ID |
| `OIDC_CONNECTIONS` | Single-line JSON policy above |
| `KC_ADMIN_TOKEN` | Short-lived admin access token authorized to manage the realm, clients and identity providers |
| `BROKER_CLIENT_ID`, `BROKER_CLIENT_SECRET` | Credentials for the particular Google or Microsoft registration being configured |
| `OIDC_MCP_CLIENT_ID` | OAuth client obtaining operator MCP tokens, if deployed. Use the client ID that requests the tokens. |

Run once per enabled alias, supplying its own credentials each time. For example:

```sh
node --import tsx deploy/configure-identity.ts google
node --import tsx deploy/configure-identity.ts microsoft
```

The command installs the first-login and post-login OTP flows, configures signed provider claims on the portal and specified MCP client, then enables the alias. Repeat it for the corporate aliases in the policy. It can be rerun for credential rotation. An existing alias managed with a different first-login flow requires manual migration. Keep Keycloak realm email verification and SMTP delivery operational. Provider secrets and admin tokens belong only in the provisioning environment.

Set the same `OIDC_CONNECTIONS` JSON in the API deployment environment and recreate the API service. In a Compose env file, put the JSON on one line inside single quotes. With an empty policy, the portal shows its existing sign-in experience. Remove the provisioning credentials from the shell after use.

## Invitations, existing accounts and recovery

- A new user opens their invitation, signs in with the invited email, completes Keycloak verification and OTP, then accepts the invitation. If the provider omits a usable email, complete the profile and verify the mailbox in Keycloak.
- An existing user signs in with their current method and chooses **Profile menu → Manage sign-in methods → Linked accounts**. They link the new provider while authenticated. Future logins use the same Keycloak subject and keep existing memberships. Address collisions on first broker login require this explicit linking step.
- If the wrong provider account is selected, use **Sign in with another email** from the invitation. Recover provider passwords at Google or Microsoft. Use Keycloak's recovery flow for a local password. An administrator can assist with a lost authenticator after verifying the person's identity.
- Existing memberships already bound to a subject continue to work under the configured policy. For an old unclaimed membership, issue a fresh invitation. Only the configured, unclaimed bootstrap company owner can be activated by a verified login without an invitation.
- An applicant signs in with the original country and email link. A person who serves two schools can hold multiple memberships. Each membership is evaluated independently for the current identity connection.

## Pilot and rollback

Use invited test accounts at a Workspace school and an Entra institution. Confirm the complete provider consent, mailbox verification, OTP, invitation and subsequent sign-in sequence. Link an existing user, verify the original membership remains, and repeat with a provider account using the wrong email. Check a revoked member, an application sharing an inbox across countries, and a suspended school's module launch. In an organization-restricted school, try its generic provider button as well as its dedicated button. Only the dedicated connection should grant that membership.

To retire a connection, migrate its users to an approved alternative, update the policy, and disable the broker in Keycloak. Keep the school's and staff's required-connection lists in place during migration. Removing an entire school policy allows the school's standard login methods again. Changing the API policy and restarting the service rechecks existing portal sessions against the new rules.
