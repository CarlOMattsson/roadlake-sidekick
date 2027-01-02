# Bygg, installera och para ihop Android

[English](pair-android.md)

<!-- description: Ladda ner den signerade Android-appen eller bygg den ur källkoden, installera den och koppla telefonen till din server med en engångskod. -->

Ladda ner den signerade Android-appen eller bygg den ur källkoden, installera den och koppla telefonen till din server med en engångskod.

**Vill du bara koppla en telefon till en server som redan körs?** [Installera appen](#installera) och följ sedan [På en självhostad server](#på-en-självhostad-server). Fungerar det inte, se [Felsökning](#felsökning).

## Vad appen gör och inte gör

Appen är en andra yta mot samma Sidekick-server, bredvid Claude. Den pratar med serverns companion-rutter
under `/companion/v1/` och inget annat.

Vad du kan göra i den, och vad som ligger kvar i Claude, står i guiden: [Android-appen](../guide/android-app.sv.md).
Den skickar aldrig något meddelande och pratar inte med Claude.

Den har ingen QR-läsare och ingen kamerabehörighet: kopplingskoden skrivs, klistras in eller kommer med en
kopplingslänk. Den säkerhetskopierar eller flyttar inte sin inloggningsuppgift (`android:allowBackup="false"`). Den
kräver Android 7.0 eller nyare (`minSdk` 24). Android 13 och nyare frågar en gång om lov att visa aviseringar, efter
parkopplingen. Det finns ingen iOS-app.

## Ladda ner den signerade appen

Varje release på repots GitHub Releases-sida har en signerad `sidekick-X.Y.Z.apk`, byggd och signerad av
releaseflödet med underhållarens nyckel, bredvid `SHA256SUMS` och dess signatur (`SHA256SUMS.sigstore.json`).
Ladda ner APK:n och de två filerna, kontrollera dem enligt
[Verifiera en release](../maintainers/release.sv.md#verifiera-en-release) (`sha256sum -c SHA256SUMS`, sedan
`cosign verify-blob` och `apksigner verify --print-certs`) och gå vidare till [Installera](#installera). Senare
releaser installeras över den, eftersom de signeras med samma nyckel. Du kan också bygga appen själv, som nedan. En
egenbyggd app har en annan nyckel och kan därför inte uppdatera den nedladdade eller tvärtom: avinstallera den gamla
först och para ihop igen.

## Bygg själv

### Krav

| Verktyg | Version | Källa |
| --- | --- | --- |
| JDK | 21 (CI använder Temurin 21; Kotlin-målet är JVM 21) | `.github/workflows/ci.yml`, `frontend/android/app/build.gradle` |
| Android SDK | Plattform 36 (`compileSdk` och `targetSdk` är 36) | `frontend/android/variables.gradle` |
| Node.js | 22 (CI låser 22.23.4) med npm 10 | `.node-version`, `frontend/package.json` |
| Gradle | 9.9.4, hämtas av wrappern (`./gradlew`) | `frontend/android/gradle/wrapper/gradle-wrapper.properties` |

Peka ut SDK:n för Gradle med `ANDROID_HOME`, eller med `sdk.dir=<path>` i en fil som heter `local.properties` i frontendens mapp `android`
(filen ignoreras av git). Första bygget hämtar Gradle och beroendena för Android och Kotlin från Googles och
Maven Centrals arkiv, så det kräver internet.

### Lägsta WebView

Appens vyer är en webbsida som visas i Android System WebView, som uppdateras separat från Android. `minSdk` 24 säger
inte vilken WebView du har, så appen anger ett eget lägsta krav: **Android System WebView (Chromium) 123 eller
senare**. 123 är första versionen med CSS-funktionen `light-dark()`, som vyerna använder inbyggt. Samma nummer är
`target` och `cssTarget` i mobilbygget (`frontend/vite.mobile.config.ts`; appen har ingen browserslist),
`MIN_CHROMIUM_MAJOR` i `WebViewRequirement.kt` och `minWebViewVersion` i `frontend/capacitor.config.ts`;
`WebViewRequirementTest` fallerar om de skiljer sig. Vid start läser appen den installerade WebView-versionen. Är den
äldre visar appen en kort förklaring (svenska eller engelska, efter appens språkinställning) i stället för en vit
skärm. Åtgärd: uppdatera Android System WebView och Google Chrome i appbutiken. Går versionen inte att läsa startar
appen som vanligt.

### Bygg

Kör från repots rot. Webbdelen (mobilpaketet) byggs först. Sedan kopierar Capacitor in den i Android-projektet
och genererar pluginmodulen, och till sist bygger Gradle appen.

```bash
cd frontend
npm ci
npm run build:mobile          # skriver paketet till dist-mobile
npx cap sync android          # kopierar dist-mobile till Android-projektet
cd android
./gradlew assembleDebug
```

Debug-APK:n är `app/build/outputs/apk/debug/app-debug.apk` inne i `frontend/android`.

Bygget slutar i `frontend/android`. Gå tillbaka till repots rot (`cd ../..`) före serverkommandona nedan som använder
`uv --project backend`.

Kör `npm run build:mobile` och `npx cap sync android` igen efter varje ändring i webbkoden; Gradle bygger inte
om den på egen hand. `./gradlew test` kör de JVM-enhetstester som CI kör.

Debug- och releasebyggen har olika applikations-id (`com.roadlake.sidekick.debug` och `com.roadlake.sidekick`). De är alltså
skilda installationer, och var och en måste paras ihop för sig. Debugbygget signeras med Androids vanliga
debugnyckel. Det godtar också okrypterad `http` till `10.0.2.2`, `localhost` och `127.0.0.1`, så att en
emulator når en server på samma dator. Alla andra adresser måste vara `https`, och releasebygget godtar inget
annat.

**Release.** Repot innehåller ingen signeringskonfiguration och ingen nyckel. `./gradlew assembleRelease` ger
en osignerad APK; signera den med din egen nyckel och förvara nyckeln utanför repot. Publicering i en
appbutik tas inte upp här.

## Installera

- **adb**: slå på utvecklaralternativ och USB-felsökning på telefonen, anslut den och kör sedan
  `adb install -r sidekick-X.Y.Z.apk` för den nedladdade appen, eller `adb install -r app/build/outputs/apk/debug/app-debug.apk` (från `frontend/android`) för ditt eget debugbygge.
- **Sidladdning**: kopiera APK:n till telefonen och öppna den. Android ber dig tillåta installation från den
  app som öppnade filen ("installera okända appar"), och Play Protect kan varna för en okänd utvecklare.

För påminnelser installerar du också en UnifiedPush-distributör. Appen är byggd och testad med Android-appen
**ntfy**. Öppna den en gång efter installationen. På nyare Android-versioner: ställ in dess batterianvändning
på obegränsad, annars kan väckningarna bli fördröjda.

## Server: det som måste vara påslaget

Companion-rutterna är avstängda som förval och finns inte ens på den publika ytan förrän du slår på dem
(`backend/src/sidekick/shared/config/`, `companion_enabled`; `backend/src/sidekick/api/public_surface.py`).

Rutterna, deras parametrar, förfrågningskroppar, den enhetsbehörighet varje rutt kontrollerar och den slutna listan över
avslag publiceras som ett OpenAPI 3.1-dokument,
[`contracts/companion-api.generated.json`](../../contracts/companion-api.generated.json), genererat från de registrerade
rutterna (`python -m sidekick.api.export_companion_contract`); CI fäller bygget när det är föråldrat. Ett lyckat svar är
det strukturerade innehållet från MCP-verktyget med samma namn
([`contracts/mcp-tools.generated.json`](../../contracts/mcp-tools.generated.json)).

| Variabel | Behövs för | Förval |
| --- | --- | --- |
| `SIDEKICK_COMPANION_ENABLED=true` | Parkoppling och hela appen. Starta om API:et efter ändringen. | `false` |
| `SIDEKICK_PUSH_ENABLED=true` | Att köa och skicka påminnelser. Sätt den på API:et **och** push-workern. | `false` |
| `SIDEKICK_PUSH_ALLOWED_HOSTS` | Värdar som en telefon får registrera som sin push-ändpunkt. Lägg till din egen ntfy-värd här. | den publika ntfy-servern |
| `SIDEKICK_PUSH_AUTH_HOST` och `SIDEKICK_PUSH_AUTH_TOKEN` | Bara för en egen ntfy-server som kräver en token för att publicera. Värden måste också stå i listan över tillåtna värdar. | inte satta |
| `SIDEKICK_OWNER_TIMEZONE` | Tidszonen för "idag", sammanfattningens tid och de tysta timmarna. | det inbyggda förvalet |
| `SIDEKICK_PUSH_SUMMARY_TIME`, `SIDEKICK_PUSH_DUE_LEAD_MINUTES`, `SIDEKICK_PUSH_QUIET_START`, `SIDEKICK_PUSH_QUIET_END` | När påminnelserna skickas. | 08:00, 15 minuter, 21:00, 07:00 |
| `SIDEKICK_ENABLED_ROOMS` | Vilka rum servern (och därmed appen) visar. Kommunikation och Bibliotek är av om de inte nämns. | alla rum utom Kommunikation och Bibliotek |

Telefonen måste nå servern över **HTTPS** på en publik adress, samma slags adress som Claude använder för
anslutningen (se självhostingguiden nedan). Exemplet på Caddyfile i `deploy/selfhost/` skickar redan vidare exakt de companion-sökvägar som behövs, och API:et svarar
med en vanlig 404 på dem tills flaggan är på.

För en självhostad installation sätter du dem i `selfhost.env`; se
[Första starten på en server](../start/self-hosted-server.sv.md). Jobbpaketet för jobbdatorn håller med avsikt
companion och push avstängda och har ingen väg för telefoner.


## På en självhostad server

På en självhostad server är serversteget, i ordning:

1. Sätt `SIDEKICK_COMPANION_ENABLED=true` i `selfhost.env` och skapa sedan om API:et:
   `docker compose --env-file selfhost.env up -d --force-recreate api`.
2. Skriv ut en parningskod (den fungerar en gång, i 10 minuter; rättigheterna den skriver ut är dem telefonen får):

   ```bash
   docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli pair --label "My phone" --preset app
   ```

3. Ange i appen din servers adress (`https://<your-domain>`, inget efter värdnamnet) och koden `rspair_...` från JSON-
   svaret på standard ut.

För påminnelser på telefonen behövs också push: se "Push-påminnelser" i
[Push-påminnelser](push-reminders.sv.md) (`--profile push`, och `sh ntfy-init.sh` för den egna
ntfy-servern).

## Para ihop en telefon

Parkopplingen är ett engångssteg som den som driver servern gör. Kommandot skriver ut en kod som telefonen
byter mot en egen inloggningsuppgift; den uppgiften ser du aldrig.

Från en utcheckning (utveckling eller en värd som har backendmiljön), kört från repots rot:

```bash
uv run --project backend python -m sidekick.companion.cli pair --label "My phone" --preset app \
  --server-url https://sidekick.example.com
```

`--server-url` är adressen telefonen når servern på (schema och värd, inget efter; bara `https`, och `http` bara för
`localhost`, `127.0.0.1` och `10.0.2.2` vid utveckling). Den är valfri: med den skriver kommandot också ut en
kopplingslänk (se nedan).

För en självhostad installation kör du samma modul inne i den körande API-containern, från
`<repot>/deploy/selfhost` (där `selfhost.env` finns). `-T` håller standard ut ren, så att JSON-svaret inte blandas med
terminalutdata:

```bash
docker compose --env-file selfhost.env exec -T api \
  python -m sidekick.companion.cli pair --label "My phone" --preset app --server-url https://<din-domän>
```

Det här får du:

- På stderr: rättigheterna telefonen får (på språket i `SIDEKICK_MCP_APP_LOCALE`), tiden då koden slutar
  gälla och hur länge inloggningsuppgiften gäller.
- På stdout: ett JSON-dokument. `pairing_secret` är koden (den börjar med `rspair_`); den visas bara nu.
  Med `--server-url` finns också `pairing_link`: `sidekick://pair?server=<url-kodad adress>&code=<kod>`, och
  `pairing_check`, en sexsiffrig kontrollkod som `846 345` (skrivs också på stderr).

Att tänka på:

- Utan `--scope` eller `--preset` ger `pair` telefonen alla rättigheter (`--preset app`): uppgifter (läsa, klarmarkera,
  skapa, ändra, lägga i papperskorgen och återställa, och radera uppgifter i papperskorgen för gott), att skapa och ändra
  domäner, processer, projekt och sparade vyer, aviseringar, Inköp, Dagbok, startvyn, förslagsinkorgen inklusive att
  godkänna, avvisa och ångra
  (`companion:suggestions:decide`), läsbiblioteket och dagens repetitionskort, att flytta en uppgift till imorgon från en
  påminnelse och licensraden. Det finns en ägare, så telefonen får inte sina rättigheter en och en. En telefon som parades
  tidigare med presetet `app` (den har `companion:tasks:read`, `companion:tasks:complete` och `companion:push` och inget
  utanför presetet) får alla när servern startar (inget tas bort, och granskningsloggen får en rad med skälet
  `default_all`), så `grant` behövs inte. En enhet som parades med en egen `--scope`-lista utan en av de tre ändras inte,
  och det gör inte heller en klocka, som har `companion:today:read`; ge en sådan enhet mer med `grant`. En telefon som
  parades innan push-rätten fanns behöver en enda `grant --preset app`. Det som står kvar:
  en borttappad telefon stängs ute med `revoke`, och ett rum som `SIDEKICK_ENABLED_ROOMS` lämnar utanför är fortfarande
  av. Biblioteksrutterna kräver rummet `library` och ägarens egen strömbrytare i appen; är den av svarar de 422 med skälet
  `library_off`. En sparad text får vara 200 000 tecken; en omvänd proxy framför servern måste släppa igenom en kropp på
  1 MiB på `POST /companion/v1/library/captures` (`deploy/selfhost/Caddyfile.example` gör det). Du kan fortfarande ange
  `--scope companion:…`-värden (kan upprepas) för att parkoppla en enhet som ska ha mindre, så länge listan lämnar ut
  `companion:tasks:read`, `companion:tasks:complete` eller `companion:push`.
- Koden gäller **en gång** och i **10 minuter** (`PAIRING_TTL` i `backend/src/sidekick/companion/service.py`).
- Utan `--user-id <uuid>` använder kommandot installationens enda aktiva ägare, och det vägrar om det inte
  finns exakt en.
- `--device-days N` (1 till 90, förval 30) anger hur länge telefonens inloggningsuppgift gäller.
- Koden är vanlig text. Det finns ingen QR-kod: klistra in eller skriv den i appen, eller använd kopplingslänken.
- Kopplingslänken innehåller koden, så behandla den som koden: skicka den bara till din egen telefon (en anteckning
  eller ett meddelande till dig själv) och dela den inte. Den slutar gälla efter en användning eller 10 minuter.

**Enklast: kopplingslänken.** Öppna `pairing_link` på telefonen (tryck på den i ett meddelande eller en anteckning).
Sidekick öppnas, visar "Koppla till <din server>?" och en **kontrollkod**, och kopplar först när du trycker på
**Koppla**; **Avbryt** släpper länken. Jämför kontrollkoden med den som `pair` skrev när du skapade koden: skiljer de
sig åt kommer länken inte från ditt kommando, så tryck **Avbryt**. Länken ensam kopplar ingenting, eftersom vilken app
eller sida som helst kan öppna en sådan länk: koppla bara om du själv skapade koden.

**Varför länken inte är en verifierad Android App Link.** En App Link (`https`, `android:autoVerify="true"`) visar för Android att
appen hör till domänen i länken, genom en `assetlinks.json` på den domänen som anger appens paketnamn och
signeringscertifikatets fingeravtryck. Det går inte här: Android läser vilka domäner en app får verifiera ur manifestet när
appen byggs, och varje ägares domän är en annan, så den utgivna appen kan inte namnge din (ett jokertecken kan inte
verifieras), och ett eget bygge skulle behöva lista din domän och signeras med din egen nyckel. En fast `roadlake.com`-väg
skulle inte heller hjälpa, eftersom länken måste peka på din server, inte på vår. Appen använder därför ett eget schema, `sidekick://pair`, och skyddet ligger i koden och i appen:

- Koden gäller en gång och i 10 minuter, och servern begränsar misslyckade försök per adress. En app som fångade länken
  efter att du kopplat (eller efter 10 minuter) får ingenting.
- Länken kopplar aldrig av sig själv. Appen visar serverns värd, "Koppla till <värd>?", och väntar på att du trycker på
  **Koppla**; en länk som anger en server du inte väntade dig avvisar du med **Avbryt**. En värd med lookalike-tecken
  från ett annat alfabet visas i sin ASCII-form (`xn--…`).
- Appen visar också en kontrollkod, sex siffror som härleds ur kopplingskoden (de fyra första byten av dess SHA-256,
  modulo 1 000 000), och serverns `pair`-kommando skriver samma siffror. En länk som någon annan har skrivit bär en kod
  som du aldrig skapat, så dess siffror stämmer inte med dem i din terminal. Det fångar den verkliga attacken mot en
  egen server, en länk som pekar telefonen mot någon annans server, utan något extra steg för dig: terminalen är redan
  öppen. Kontrollkoden är ett jämförelsehjälpmedel, inte en hemlighet, och den ersätter inte värdfrågan: den visar att
  koden är din, värdraden visar var den ska användas. Dela inte kontrollkoden tillsammans med länken (i samma meddelande
  eller skärmdump), annars visar den inte längre att länken är din. Kan appen inte visa kontrollkoden håller den
  **Koppla** avstängd och säger det: koppla då för hand.
- Länken tolkas strikt: exakt en `server` och en `code`, ett `https`-ursprung utan sökväg, en kod av rätt form,
  högst 1024 tecken. Allt annat ignoreras.
- En länk som når en telefon som redan är kopplad släpps, och appen säger det en gång.
- Manifestet har ett enda länkfilter, för `sidekick://pair`, inget `https`-filter och två delningsmål, ren text och bilder (se "Dela till Sidekick"); `WidgetResourcesTest` fallerar om ett till läggs till.
- Vill du inte förlita dig på länken, använd kopplingsskärmen för hand: koden går då aldrig genom någon annan app.

Det schemat inte kan hindra är en annan installerad app som också registrerar `sidekick://pair` och som Androids
appväljare väljer (eller är den enda), så att den läser länken före Sidekick. Skicka länken bara till dig själv, kontrollera vilken app som
öppnas och skriv koden för hand om du tvivlar på telefonen. Koden är värdelös efter första användningen.

**För hand.** Öppna Sidekick på telefonen. Kopplingsskärmen talar appens språk (svenska som förval; se [Språk](../reference/languages.sv.md#android-appen)) och har en hjälprad "Var hittar jag koden?". Den frågar efter:

1. **Serveradress**: ursprunget för din Sidekick-server, till exempel `https://sidekick.example.com`. Inget
   efter värden: ingen sökväg (inte `/mcp`), ingen frågesträng, ingen inloggning. Utelämnar du `https://`
   lägger appen till det.
2. **Kopplingskod**: strängen `rspair_…`. Tryck på "Visa koden" för att kontrollera det du klistrade in.

Tryck på Koppla (eller tangentbordets Gå-tangent i kodfältet). Varje fält visar sitt eget fel: ett tomt fält, en
adress som inte är ett `https`-ursprung, en kod som är för kort eller har tecken som en kod aldrig har. Appen frågar
sedan om lov att visa aviseringar (Android 13 och nyare).

Idag-widgeten är som förval 4x2 rutor stor (du kan ändra storleken). Före kopplingen visar den meddelandet "Koppla
Sidekick" med en knapp **Koppla** som öppnar appen på kopplingsskärmen.

### Dela till Sidekick

I vilken app som helst med en delaknapp (webbläsare, e-post, chatt) väljer du **Sidekick** för att skicka text eller en länk
dit. Appen öppnar ett litet ark med den delade texten och en titel du kan ändra, och frågar om det ska sparas som **Uppgift**
(texten, som innehåller länken, blir dess anteckning) eller läggas i **Dagens dagbok** (ett nytt inlägg på dagens datum).
Ingenting skrivs innan du trycker **Spara**, och ingenting skickas någon annanstans än till din egen server. Arket kräver samma
rättigheter som snabbformulären (`companion:work:write`, och dagboksrättigheterna för dagboksvalet). Utan anslutning sparar
arket texten på telefonen och säger att den skickas när nätet finns (se "Skriva utan nät"); nytt försök har samma
idempotensnyckel, så texten skrivs aldrig två gånger. Kan telefonen inte spara den heller säger arket att det inte gick att
spara och behåller din text, så du kan trycka **Spara** igen. Är telefonen
inte kopplad än säger kopplingsskärmen att den delade texten väntar, och arket öppnas efter kopplingen. Tills du har
sparat den finns den delade texten bara i minnet: den är borta om appen stängs dessförinnan.

Du kan också dela en eller flera bilder (högst tio åt gången) och lägga till dem i **dagens dagbok**. Appen visar en
förhandsvisning, och ingenting skickas innan du trycker **Lägg till i dagboken**. Varje bild görs mindre på telefonen,
vilket också tar bort plats, kamera och tid ur den, innan den skickas. Det kräver dagboksrättigheterna och nät: bilder
väntar inte på telefonen för att skickas senare, och de är borta om appen stängs innan de har lagts till. En bild som
appen inte kan läsa, eller som är över 120 megapixel, hoppas över, och appen säger det, liksom när servern nekar en bild
eller dagen redan har så många den rymmer. Medan bilderna läggs till stänger Tillbaka inte arket, och något annat du delar
väntar tills du har stängt det. Andra filer tas inte emot.

### Se vad som avbryter

**Inställningar, Avbrott** räknar vilka appar och kanaler som skickar aviseringar och vilka av dem som ger ljud eller
vibration, i dag och de senaste sju dagarna, och föreslår var en ändring i Androids egna inställningar skulle hjälpa.
Allt sker i telefonen (Android 10 eller nyare) och är av tills du ger Sidekick åtkomst till aviseringar. Skärmen
berättar vad som läses och sparas innan den öppnar Androids inställning. För en APK som installerats utanför en
appbutik kan Android 13 och nyare svara att inställningen är begränsad: öppna appinformationen (skärmen har en knapp),
välj **Tillåt begränsade inställningar** i menyn med tre punkter och försök igen.

Överst står den källa där en ändring gör mest nytta, med en knapp till Androids egen inställning för kanalen. Det är där
en avisering tystas: Sidekick tystar ingenting själv. Det du öppnar därifrån hamnar i listan **Öppnat i Android**, så att
du hittar tillbaka, och nästa källa tar dess plats. Sidekick ser inte vad du ändrade i Android; tryck på **Jag ändrade
inget** om du lät det vara. En källa du har öppnat föreslås inte igen på en vecka.

**Andra val** leder till tre regler, för en kanal eller för hela appen. Innan du sparar en regel visar skärmen vad den
hade gällt de senaste sju dagarna, och vad siffrorna inte kan säga.

- **Samla**: aviseringarna kommer och låter som vanligt, och finns dessutom i din sammanfattning två gånger om dagen. Det
  kräver att samlingen är på, se nedan. För en hel app gäller den kanalerna som visas när du sparar.
- **Släpp alltid fram**: Sidekick slutar föreslå att den tystas. För en hel app gäller den kanalerna som visas när du
  sparar, inte sådana som appen får senare.
- **Skydda**: Sidekick läser inte texten och räknar aviseringarna bara i antalet utan app. För en hel app gäller den även
  kanaler som kommer senare. Det som redan har räknats finns kvar i siffrorna.

**Samla aviseringar** är av tills du slår på det, på en skärm som säger vad som sparas. Från och med då sparar Sidekick
app, kanal, tid, rubrik och text ur aviseringar från alla dina appar, också konversationer, krypterat i telefonen i högst
30 dagar. Det gäller även appar som du inte har någon regel för. Samtal, larm, bank, säkerhet och det du skyddar sparas
aldrig. Koder känns igen och hoppas över, men en ovanlig kod kan missas. När en app uppdaterar en avisering sparas det
den visar då, och i en del appar är det också rader från innan du slog på samlingen eller raderade.

- Sammanfattningen kommer 12:00 och 17:30; du kan välja två andra tider under **Samlat**. Aviseringen visar bara ett
  antal. Tryck på den för att läsa det samlade app för app och öppna appen det kom från.
- Originalen ligger kvar och låter som förut. Tysta dem i Android om det räcker med sammanfattningen.
- **Skapa uppgift** under en avisering öppnar uppgiftsformuläret med en föreslagen titel. Aviseringens text hamnar i
  uppgiftens anteckning bara om du slår på **Ta med text från aviseringen**, så som du lämnar den, under raden ”Från en
  avisering:”. Utan texten säger anteckningen ”Uppgiften skapades från en avisering.”, vad titeln än är. Det du sparar blir en vanlig uppgift på din server, som Claude kan läsa; inget annat ur aviseringen skickas.
  Aviseringen ligger kvar, och listan visar att en uppgift har skapats av den.
- Är samlingen av samlar en sådan regel ingenting.
- Stänger du av raderas text, rubriker och avsändare som har sparats. **Radera sparad text** gör samma sak men låter
  samlingen vara på. Antal per app och kanal, dina regler och listan **Öppnat i Android** finns kvar. Tar du tillbaka
  åtkomsten sparas inget nytt; det som redan är sparat går att läsa tills det är 30 dagar gammalt eller du raderar det.
- **Radera allt**, längst ned under Avbrott, raderar också antal, regler och listan, och stänger av samlingen. **Radera
  regler och lista** låter den vara på: då sparas text också från det du hade skyddat.
- Android 13 och nyare visar ingen bild av Sidekick bland de senaste apparna medan det samlade är framme.
- Skyddar du en kanal eller app raderas det som har sparats från den.

En regel ändrar ingen avisering. Under **Dina regler** kan du ta bort en regel, ångra den senaste ändringen och pausa alla
regler med ett reglage; det du har skyddat är skyddat också under en paus. Kan reglerna inte läsas räknas allt som skyddat
tills de kan det. Har de gått förlorade för gott är också skyddet borta: då stängs samlingen av, det sparade raderas och
skärmen säger till. Har två appar samma namn får den andra ett nummer efter sig, som ”Klocka (2)”.

Ingen avisering tas bort, fördröjs eller ändras. Sparas: dina regler med de senaste ändringarna och vilka inställningar
du öppnat i Android, med appens och kanalens namn, och antal per dag, app och kanal, krypterat i telefonen, tills du
raderar dem. Siffrorna har ingen meddelandetext, rubrik eller avsändare; det sparas bara medan samlingen är på. En
konversation räknas bara under sin app, eftersom appar ofta döper dess kanal efter en person eller ett telefonnummer;
för att känna igen en sådan kanal sparas ett nyckelat fingeravtryck av den, inte namnet. Även en gruppsammanfattning
räknas bara under sin app. Samtal, larm, koder, banker, säkerhet och pågående aktiviteter räknas bara som ett antal utan
app; inget annat om dem sparas, inte heller deras kanal. En persons namn kan ändå sparas om en app döper en kanal efter
personen och lägger en avisering där som inte hör till något av det nyss nämnda, inte visar att det är en konversation
och inte visar namnet, även när kanalens meddelanden är koder eller skyddade på annat sätt. Inget skickas till din
server eller till Claude av sig självt; bara en uppgift som du skapar av en samlad avisering och sparar går till din server. Du kan när som helst stoppa räkningen, radera siffrorna (det samlade följer med; reglerna och
listan över öppnade inställningar finns kvar), radera reglerna och den listan (siffrorna finns kvar), radera allt eller
ta tillbaka åtkomsten; det som kommer medan räkningen är stoppad räknas inte i efterhand heller. Att koppla från
telefonen från servern raderar inte siffrorna.

### Hälsodata från Health Connect

Appen kan läsa dagssiffror ur Health Connect på Android 9 eller nyare. Android 14 och nyare har Health Connect inbyggt;
på Android 9 till 13 är det en egen app. Allt här är avslaget från början, fungerar bara när den kopplade servern har
hälsofunktionerna påslagna, och Sidekick fungerar som förut utan Health Connect. Appen använder inga Google
Play-tjänster.

Varje kategori har sin egen strömbrytare och sin egen Android-behörighet, som begärs när du slår på den. Alla ger bara
läsning:

| Kategori | Android-behörighet (`android.permission.health.…`) |
| --- | --- |
| Sömn | `READ_SLEEP` |
| Steg | `READ_STEPS` |
| Sträcka | `READ_DISTANCE` |
| Aktiv tid | `READ_ACTIVITY_INTENSITY` på Android 16, eller på Android 14 och 15 med Androids systemtillägg 16; annars `READ_EXERCISE` |
| Träning | `READ_EXERCISE` |
| Vilopuls | `READ_RESTING_HEART_RATE` |
| Hjärtrytmvariation | `READ_HEART_RATE_VARIABILITY` |

- En siffra per kategori och dag lämnar läsaren, med namnet på appen den kom från; för träning även antal pass och vilka
  sorters pass. Klockslag, sömnstadier, rutter, titlar och anteckningar gör det inte. Dagarna räknas i din tidszon, en
  dag utan data har ingen siffra och ingen dag före den du slog på kategorin läses.
- Aktiv tid är den aktivitet som Health Connect har mätt där Android har det måttet (se tabellen), annars längden på den
  träning som registrerats den dagen. Appen säger till när det är det senare, och jämför aldrig de två.
- Där två appar registrerar samma steg, sträcka eller aktivitet avgör Health Connects egen prioritetsordning, som du
  ställer in i Health Connect. För sömn står en apps sömnpass för natten (två av dess pass med mindre än en timme emellan
  räknas som ett), och för vilopuls och hjärtrytmvariation den app som har flest mätningar den dagen.
- Siffrorna skickas till din server bara för de kategorier du har sagt ja till att lagra där. Telefonen sparar den
  senaste siffran i varje kategori och det som väntar på att skickas, krypterat och utanför säkerhetskopior, och raderar
  det när du drar tillbaka eller kopplar från. Utan nät slår ett tillbakadragande igenom på telefonen direkt och
  upprepas tills servern har fått det. När du kopplar från försöker telefonen en gång till, och säger till om servern
  har kvar datan.
- Att ta tillbaka en Android-behörighet slutar läsningen och raderar ingenting på din server. En dag raderas där bara när
  den har försvunnit ur Health Connect medan appen den kom från har kvar andra dagar.
- Om hälsofunktionerna stängs av på servern läses och skickas ingenting, och det som väntar sparas i en vecka.
- Appen läser när du öppnar den. Den läser inte i bakgrunden.
- De dagliga frågorna schemaläggs på telefonen, inom de tider du väljer, med en egen aviseringskanal. Ingen behörighet
  för exakta alarm används, så en sovande telefon kan visa en fråga sent, men aldrig utanför de tiderna.

Health Connect visar Sidekicks förklaring av behörigheterna när du frågar varför, och där tar du också tillbaka dem.

### Skriva utan nät

En uppgift du skapar eller ändrar, ett projekt du ändrar och en dagboksanteckning du skriver eller ändrar medan telefonen
saknar anslutning väntar på telefonen och visas med **Väntar…** i Arbete och dagboken. De skickas, i den ordning du gjorde
dem, så fort det finns nät, också med appen stängd. Varje skickas med nyckeln från sitt första försök, så inget skrivs två
gånger. Dagbokstext väntar i en fil som är krypterad med en nyckel i telefonens säkra nyckellager; den lagras aldrig i klartext,
loggas aldrig och raderas när servern har tagit emot den och när du kopplar bort telefonen från servern.

Om servern vägrar en väntande skrivning (posten ändrades någon annanstans, eller finns inte längre) sparar appen den i ett
kort med rubriken "Det här skickades inte", med det du skrev, så att du kan kopiera det, och du tar bort den eller försöker
igen. En skrivning som väntat mer än sju dagar sparas på samma sätt. Papperskorgen och att ta tillbaka kräver nät och köas
aldrig. En ändring av en post som appen inte har visat sedan den öppnades köas inte.

### Lista, utöka och spärra telefoner

```bash
uv run --project backend python -m sidekick.companion.cli list
uv run --project backend python -m sidekick.companion.cli revoke --device-id <id>
uv run --project backend python -m sidekick.companion.cli grant --device-id <id> --preset app
```

(Självhostat: från `deploy/selfhost`, använd formen `docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli …`.) `list` skriver ut
varje enhets `id`, etikett, rättigheter, utgångstid, `revoked_at` och `last_used_at`; det skriver aldrig ut en
hemlighet. `revoke` stänger ute telefonen och tar bort dess push-registrering; appen går tillbaka till kopplingsskärmen nästa gång den kontaktar servern. `grant`
lägger bara till rättigheter på en redan parkopplad telefon (till exempel när du har slagit på ett rum); det
tar aldrig bort några. På telefonen gör Inställningar, "Koppla från den här telefonen" samma sak för just den
telefonen och tömmer den. Använd `revoke` för en borttappad telefon.

### Hur länge en inloggningsuppgift gäller

En telefons inloggningsuppgift gäller i 30 dagar som förval (`--device-days`, högst 90). Under de sista 7
dagarna förnyar den sig själv, utan att ägaren gör något: appen försöker när den kommer i förgrunden och i
widgetens återkommande bakgrundsjobb, via `POST /companion/v1/device/renew`. Varje förnyelse ger en ny
inloggningsuppgift med full giltighetstid igen. Den gamla fungerar i 10 minuter till, så att ett svar som gick
förlorat kan hämtas på nytt, och högst 5 förnyelser lyckas per 24 timmar. En telefon som inte används förrän
efter utgångstiden måste paras ihop igen med en ny kod.

## Felsökning

| Det du ser (svensk text) | Trolig orsak och åtgärd |
| --- | --- |
| "Adressen måste börja med https:// och bara innehålla servern." | Adressen har en sökväg, frågesträng eller inloggning, eller använder `http`. Använd bara ursprunget. `http` fungerar bara i debugbygget, och bara för `10.0.2.2`, `localhost` och `127.0.0.1`. |
| "Koden ser inte rätt ut." | Den inklistrade koden är avklippt eller har extra tecken. Klistra in hela strängen `rspair_…`. |
| "Koden gäller inte längre eller är redan använd. Skapa en ny." | Servern svarade 401 `pairing_invalid`: koden är äldre än 10 minuter, har redan använts en gång eller är fel. Kör `pair` igen. |
| "Servern kunde inte nås…" eller "Servern svarade inte." | Felskriven adress, problem med DNS, TLS-certifikat eller tunnel, eller inget internet på telefonen. Öppna serverns adress i telefonens webbläsare för att testa att den går att nå och att certifikatet är giltigt. |
| "Kopplingen misslyckades. Försök igen." | Servern svarade något annat, oftast 404 för att `SIDEKICK_COMPANION_ENABLED` inte är `true` (eller för att API:et inte startades om). |
| "För många försök. Vänta en minut och försök igen." | Ändpunkten för parkoppling tillåter 10 misslyckade försök per minut och adress. En adress som nyligen har misslyckats hålls också tillbaka när alla adresser tillsammans har nått 10, och från alla adresser tillsammans släpps högst 300 i minuten igenom. Därutöver finns en liten reserv på 3 försök i minuten, och en lyckad parkoppling räknas inte. Den som har många adresser kan fortfarande fördröja en ny parkoppling. Bakom en tunnel eller proxy delar alla besökare samma adress. Vänta en minut. |
| "Kopplingen har upphört. Koppla igen." | Servern nekade telefonens inloggningsuppgift (401): telefonen har spärrats, uppgiften har löpt ut eller ägaren har inaktiverats. Para ihop igen med en ny kod. |
| Inställningar: "Installera appen ntfy för att få aviseringar." | Ingen UnifiedPush-distributör är installerad. Installera ntfy och öppna Sidekick igen. |
| Inställningar: "Aviseringar är avstängda för Sidekick." | Tillåt aviseringar för Sidekick i telefonens systeminställningar. |
| Test: "Aviseringar är avstängda på servern." | `SIDEKICK_PUSH_ENABLED` är inte `true` på API:et. |
| Test: "Aviseringar är inte kopplade än." | Servern har ingen push-registrering för den här telefonen: appen ntfy saknas, behörigheten är nekad eller ändpunktens värd står inte i `SIDEKICK_PUSH_ALLOWED_HOSTS` (servern svarar 422 `endpoint_not_allowed`). |
| Testet köades men inget kommer fram | Push-workern är inte igång, batterioptimering är på för ntfy eller så har den publika ntfy-servern nått sin dygnskvot (workern backar och försöker igen). |
| `pair`: "pass --user-id: there is not exactly one active owner" | Installationen har ingen eller flera aktiva användare. Ange `--user-id <uuid>`. |
