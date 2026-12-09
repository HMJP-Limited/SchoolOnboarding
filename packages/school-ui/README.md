# SchoolOps UI

The operations portal and independently deployed school systems can share this React 19 UI package. It accepts presentation data as props. Each application supplies its own routing, translations, permissions and data fetching.

The portal installs the package through npm workspaces. To consume the same revision from another repository, run `npm pack --workspace @schoolops/ui`, distribute the resulting tarball through your internal package registry or artifact store, and install it in the consuming application. The package ships TypeScript/TSX source. With Next.js, add `@schoolops/ui` to `transpilePackages`. React and React DOM are peer dependencies.

Import `@schoolops/ui/styles.css` once from the root layout and wrap the application in `SchoolTheme` from `@schoolops/ui/theme`. The theme accepts `accent`, `mode` (light, dark or system) and `font` (sans or serif). `SchoolMark` accepts the school's name and light and dark logo URLs. The integration API returns these values in `snapshot.identity.appearance` and `snapshot.identity.logos`. Missing settings inherit the consuming application's defaults.

| Entry | Components |
| --- | --- |
| `@schoolops/ui/forms` | `SchoolField`, `SchoolSteps` |
| `@schoolops/ui/records` | `RecordTable`, `StatusBadge`, `StageCount` |
| `@schoolops/ui/layouts` | `SplitSignIn`, `WorkItem` |

For example, the K–12 SIS can pass its pupil records to a table and the higher-education SIS can pass its registrar's list. The components accept the labels and actions allowed by each system. Keep student data and SSO configuration in the owning repository.

The package pins Astryx core and its neutral theme to the same beta version. Use the matching CLI for prop documentation, for example `npx @astryxdesign/cli@0.7.21 component Stepper`. Test registration, mobile layout, keyboard operation and light/dark appearance on upgrades.
