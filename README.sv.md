<p align="center"><img src="assets/brand/sidekick-favicon.svg" width="112" height="112" alt="Appikonen för Roadlake Sidekick: en väg som svänger runt en sjö."></p>

# Roadlake Sidekick

<p align="center">
<a href=".github/workflows/audit.yml"><img src="https://img.shields.io/badge/dependency%20audit-pip--audit%20%C2%B7%20npm%20%C2%B7%20OSV-informational" alt="Beroendegranskning: pip-audit, npm audit och OSV-Scanner"></a>
<a href=".github/workflows/ci.yml"><img src="https://img.shields.io/badge/secret%20scanning-gitleaks-informational" alt="Hemlighetsskanning: gitleaks"></a>
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/types-pyright%20strict-informational" alt="Typkontroll: pyright strict"></a>
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/lint-ruff-informational" alt="Lint och formatering: ruff"></a>
<a href="frontend/tsconfig.app.json"><img src="https://img.shields.io/badge/types-TypeScript%20strict-informational" alt="Typkontroll: TypeScript strict"></a>
<a href="frontend/android/app/build.gradle"><img src="https://img.shields.io/badge/Kotlin%20style-ktlint-informational" alt="Kotlin-stil: ktlint"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/ci.yml"><img src="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI: status för senaste körningen på main"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/CarlOMattsson/roadlake-sidekick"><img src="https://api.scorecard.dev/projects/github.com/CarlOMattsson/roadlake-sidekick/badge" alt="OpenSSF Scorecard"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/releases/latest"><img src="https://img.shields.io/github/v/release/CarlOMattsson/roadlake-sidekick?sort=semver" alt="Senaste release"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/release-image.yml"><img src="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/release-image.yml/badge.svg?branch=main" alt="Arbetsflödet release-image: senaste körningen som byggde, skannade och signerade imagen"></a>
<a href="docs/maintainers/release.sv.md#verifiera-en-release"><img src="https://img.shields.io/badge/releases-signed%20%C2%B7%20cosign%20%C2%B7%20provenance-success" alt="Signerade releaser: cosign-signatur (Sigstore) och build provenance; se Verifiera en release"></a>
<a href="docs/maintainers/release.sv.md#verifiera-en-release"><img src="https://img.shields.io/badge/image-Trivy%20scanned-success" alt="Containerimagen skannas med Trivy innan den signeras"></a>
</p>
<p align="center">
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white" alt="Python 3.13"></a>
<a href="https://www.postgresql.org"><img src="https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL"></a>
<a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-first-informational" alt="MCP-först: Model Context Protocol"></a>
<a href="frontend/android"><img src="https://img.shields.io/badge/Android-Kotlin-3DDC84?logo=android&logoColor=white" alt="Android-app i Kotlin"></a>
<a href="LICENSE.md"><img src="https://img.shields.io/badge/license-Source%20Available-blue" alt="Licens: Source Available"></a>
<a href="https://roadlake.com"><img src="https://img.shields.io/badge/web-roadlake.com-informational" alt="Webbplats: roadlake.com"></a>
</p>

Roadlake Sidekick är en personlig assistent som du kör på din egen server: du frågar Claude om dina uppgifter, din dagbok, dina kontakter och dina inköp, och din data stannar i din egen databas.

[English](README.md) · [Dokumentation](docs/README.sv.md) · [Snabbstart](QUICKSTART.sv.md) · [Licens](LICENSE.md) · [Bidra](CONTRIBUTING.sv.md) · [Säkerhet](SECURITY.sv.md) · [Beslut](docs/decisions/log.md)

> **Status: version 0.3.0, släppt 2026-12-02.** Den signerade containerimagen och den signerade APK:n ligger som bilagor
> i [senaste releasen](https://github.com/CarlOMattsson/roadlake-sidekick/releases/latest); hur du verifierar dem står i
> [Verifiera en release](docs/maintainers/release.sv.md#verifiera-en-release). Den används dagligen med Claude, med
> Android-appen på en riktig telefon och på Linux; macOS är ännu inte provat. 0.3.0 har en enkelriktad
> databasmigrering: uppdateraren tar först en säkerhetskopia och stannar före den om du inte tillåter den.
> [Ändringsloggen](CHANGELOG.md) (på engelska) har uppgraderingsanvisningarna.
>
> Grenen `main` ligger före 0.3.0. Det som finns på `main` men inte i någon release är märkt "ännu inte släppt" nedan
> och står under Unreleased i ändringsloggen.

Sidekick samlar arbete och uppgifter, dagbok, inköp, kontakter och de samtal som väntar på dig i ett självhostat,
MCP-först system för en person.
Du pratar med det via Claude, och interaktiva MCP-appar (rum) öppnas i samtalet när du vill arbeta med resultatet.
En Android-app använder samma poster på din server.

Sidekick är **AI-först**: många ändringar görs genom att be Claude i stället för i ett formulär för varje fält.
Rummen ger direkta kontroller för de arbetsflöden som stöds, och allt lagras som varaktiga poster i din egen
PostgreSQL-databas.

## Vad du får

| Område | Funktioner |
| --- | --- |
| **Start** | Det första rummet: det som behöver uppmärksamhet nu (`get_start`), dagens uppgifter att bocka av med Ångra, dina prioriteringar, en inkorg med förslag och dina automationer. Säkra förslag godkänns i grupper om högst tre, resten väntar under en rubrik för granskning med den oberoende kontrollens utslag, och varje godkännande lämnar ett kvitto med Ångra. Ännu inte släppt: dagens tempo (Lugnare, Som vanligt eller Extra energi), kortet Nästa steg som visar ett förslag i taget, och en lugnare dag en uppgift i taget som kan flyttas till en dag med mer plats, bland de uppgifter du har märkt som flyttbara. |
| **Arbete** | Agenda, statustavla, domäner, processer, projekt, uppgifter, steg och deras åtgärder; datum och klockslag, prioritet, taggar, uppskattning, väntar-på och uppföljning, och återkommande arbete (valda veckodagar, varannan vecka, sista vardagen i månaden, eller en fast kalender). En uppgift kan länkas till ett mejl, en kalenderhändelse eller ett dokument som Claude hittat via sina egna kopplingar i Gmail, Google Kalender och Drive, Slack eller Microsoft (Outlook och Teams); Sidekick sparar länken, inte innehållet. Granskningskort i Claude går igenom många uppgifter en i taget. Ännu inte släppt: granskningskörningar, där Claude undersöker många öppna uppgifter och föreslår ett utslag för var och en utan att ändra någon av dem. Du godkänner, ändrar eller avslår varje förslag i granskningen, och ett beslut går att ångra. På en dator kan högst 25 rader som inte behöver läsas var för sig godkännas tillsammans, efter att exempel och listan över varje rad har visats. |
| **Dagbok** | Flera anteckningar per dag, egen skrivning och redigering, anteckningar och sammanfattningar skrivna av Claude, taggar, länkad kontext, en dagvy och en veckovy måndag till söndag, foton på en anteckning eller en dag med tid, plats och kamera, och de ärenden i Kommunikation som rört sig den dagen. |
| **Kontakter** | Personer, organisationer, roller, kontaktvägar, relationsanteckningar och taggar, länkade till uppgifter, projekt och dagboksanteckningar; vem du väntar på och när personen senast fanns i dagboken. |
| **Inköp** | Listor, mängder med + och −, butiksgrupper, flytt av en vara till en annan lista, avprickning och ångra, presentmottagare bland dina kontakter. Lägger du till något du har köpt förut hamnar det tillbaka på listan. |
| **Kommunikation** | Avstängt som förval: lägg till `communications` i `SIDEKICK_ENABLED_ROOMS` ([konfiguration](docs/reference/configuration.md), på engelska). Ett ställe för samtalen som väntar på dig. Claude läser din e-post och chatt via sina egna kopplingar, noterar vad som behöver svar, beslut eller uppföljning och skriver utkast som du redigerar bredvid. Kön är grupperad efter vems tur det är, och varje ärende kopplas till personerna, projekten och uppgifterna det gäller. I värdar som stöder appverktyg i MCP-appar kan Claude också öppna ett ärende, markera ärenden, byta flik och öppna nästa utkast; se [Appverktyg](#appverktyg-claude-i-rummet). Sidekick hämtar eller skickar aldrig meddelanden själv. Ännu inte släppt: du godkänner ett svar i rummet, med mottagare, bilagor (visade som filnamn, typ och storlek; Sidekick lagrar ingen fil) och om det ska skickas eller sparas som utkast hos e-posttjänsten. Claude får sedan den godkända texten en gång och skickar den via sin egen koppling. Varje ändring av svaret tar tillbaka godkännandet. |
| **Bibliotek** | Ännu inte släppt. Avstängt som förval: lägg till `library` i `SIDEKICK_ENABLED_ROOMS` och slå på det i rummets inställningar. Artiklar, sidor och texter som du vill läsa eller spara. Claude läser en sida och sparar den rensade texten; servern hämtar aldrig en adress. Du anger hur långt du har läst och vad du vill läsa härnäst, och Claude håller wikisidor som länkar källorna per ämne. Claude kan föreslå korta kort med fråga och svar ur en källa; du väljer vilka du behåller, och rummet Start visar de kort som ska repeteras varje dag. Biblioteket kan speglas till en mapp i ett [Obsidian-valv](docs/operate/library-vault.sv.md). |
| **Prioriteringar** | En kort tavla i rummet Start över vad som väger tyngst: tre nivåer, Viktigast, Viktigt och Inte nu, med högst tre poster i varje. Du ändrar den när något förändras. Assistenten använder den för att bedöma vad som kommer först, och i agendan och granskningskön i Arbete bryter den lika lägen mellan dina uppgifter. |
| **AI-steg** | Lämna en uppgift till AI: Claude gör en plan med steg för dig och för AI, du godkänner den i appen, och AI-stegen körs inom kostnadstak och ett begränsat antal försök, med varje resultat för dig att godta eller göra om. |
| **Automationer** | Återkommande AI-arbete som bara föreslår: du godkänner varje automations specifikation, dess körningar sparar förslag, och inget ändras förrän du har bestämt dig. Att tillämpa förslag som kontrollen har släppt igenom utan klick är avslaget som förval och kräver en separat bekräftelse. |
| **Färdiga samtal** | Stående uppmaningar, till exempel en morgongenomgång, som Claude kan erbjuda enligt ett schema; en instruktion du inte själv har skrivit visas som overifierad text. |
| **Kontroll** | Papperskorg och återställning, senaste ändringar, de anslutningar som kan nå Sidekick (återkallas efter en bekräftelse) och kontroller för Sidekicks minne. Permanent radering är inget publikt verktyg. |
| **Minne** | Valfritt Hindsight-minne härlett från dina poster, med omkopplare per källa, paus och undantag per post. |
| **Android** | Parkoppling, rummen Start, Arbete, Dagbok och Inköp (bocka av, lägga till och ändra uppgifter, skriva dagbok och lägga till foton, sköta listor, ta ställning till förslag), en papperskorg med ångra, en Idag-widget och påminnelser via UnifiedPush genom din egen härdade ntfy-server, med ntfy.sh som reserv. Ännu inte släppt: Kontakter, Kommunikation, Bibliotek och Kontroll i appen, under Mer; att godkänna ett svar efter skärmlås eller fingeravtryck (telefonen skickar aldrig); att dela en länk eller text till Biblioteket; påminnelseknapparna Klar, Imorgon och Om 15 min; en räkning av vilka appar som avbryter dig och en sammanfattning två gånger om dagen av de notiser du väljer, båda av tills du slår på dem och bara i telefonen; och hälsodata ur Health Connect (se Hälsodata). |
| **Klocka** | Ännu inte släppt, och ännu utan signerat bygge: en Wear OS-app i `frontend/android/wear` med dagens uppgifter (Klar och Imorgon) och inköpslistorna, en ruta och en komplikation. Serverns del av parkopplingen står i [Para ihop en klocka](docs/operate/pair-watch.sv.md): klockan visar en kort kod och du godkänner den på servern. |
| **Webbytan** | Ännu inte släppt. Avstängd som förval: en valfri sida för din egen webbläsare med Arbete, Kontakter och granskningen av granskningskörningar, i samma vyer som i Claude och med kortkommandon. Den är en egen process på en egen port, nåbar bara från din egen dator om du inte sätter en egen HTTPS-proxy på ett privat nät framför. Det finns ingen chatt på sidan. Claude kan se vad du har öppet, så du kan säga "den här", och du kan markera upp till 25 uppgifter och säga "de jag har markerat"; en omkopplare på sidan stänger av det. Se [Webbytan](docs/operate/web-workspace.sv.md). |
| **Hälsodata** | Ännu inte släppt. Inget sparas eller delas förrän du samtycker från en parad telefon. Ett värde per dag för sömn, steg, distans, aktiv tid, träning, vilopuls och pulsvariabilitet, läst ur Health Connect, och korta incheckningar om hur du mår. Start visar nattens sömn och dagens rörelse. Claude läser dem bara med ett eget samtycke. De ändrar ingen uppgift eller påminnelse och hålls utanför minne, sökning och automationer. De är inte avsedda att diagnostisera, förebygga, övervaka eller behandla något tillstånd. Se [Hälsodata](docs/guide/README.sv.md#hälsodata). |

På en bred skärm visar rumsremsan varje rums namn; på en telefon visar det öppna rummet ikon och namn, och de andra
bara en ikon.

MCP-appernas texter är på svenska som standard (`SIDEKICK_MCP_APP_LOCALE=sv`); sätt `SIDEKICK_MCP_APP_LOCALE=en` på
servern för engelska. Android-appen har en egen språkinställning; se [Språk](docs/reference/languages.sv.md#android-appen).

## Prata igenom dagen med Claude

Det effektivaste sättet att använda Sidekick är att prata med Claude i röstläget medan du går, cyklar eller kör bil. Du behöver inte diktera kommandon: låt Claude fråga om dagen och berätta fritt om det du har i huvudet. Ett samtal på tio minuter brukar ge en hel del uppgifter, dagboksanteckningar och kopplingar, och tankarna som snurrar får komma ur huvudet.

- Börja till exempel med: "Fråga mig hur dagen har varit och hjälp mig få ordning på allt jag behöver göra."
- Claude ställer följdfrågor om vem det gäller, när något ska vara klart och vad som hänger ihop. Sedan skapar Claude uppgifter, dagboksanteckningar och kontakter i Sidekick och kopplar ihop dem.
- Med andra connectors i Claude kan Claude dessutom gå igenom Slack, e-post och kalender för att lägga till uppgifter du missat och boka möten.
- Prata bara när det är säkert, till exempel handsfree i bilen.

## Prioriteringar

När du har halkat efter och har för många olika saker för att få grepp om dem finns Prioriteringar: en kort tavla att titta på. Den har tre nivåer, **Viktigast**, **Viktigt** och **Inte nu**, med högst tre poster i varje. En post är din egen korta text, och du kan ändra tavlan när något förändras.

En post kan kopplas till ett område, projekt, en process, en kontakt eller en uppgift, högst tre kopplingar. Kopplingar som assistenten föreslår är overifierade tills du bekräftar dem. En koppling blir overifierad igen om du formulerar om posten eller om det kopplade är klart eller har flyttats till papperskorgen. Assistenten kan också lägga till en rad om vad den tror att posten betyder, så att du har något att rätta.

Assistenten ser en kompakt vy av tavlan i rummet Start och kan läsa den när den gör en bedömning, till exempel när den väljer prioritet för en uppgift eller bestämmer vad den frågar om i ett dagbokssamtal. Uppgifter som hör till en bekräftad prioritet får en härledd nivå. I agendan och granskningskön i Arbete avgör nivån när allt annat är lika, så när många saker har passerat sitt datum kommer det som betyder mest först. Datum väger fortfarande tyngst, tavlan skriver aldrig över en uppgifts egen prioritet, och ingenting döljs eller tystas.

Ändringar sparas som historik, så en tidigare dag i dagboken kan visa vad som var viktigt då. Prioriteringar hålls borta från loggar och skickas inte till det valfria minnesverktyget.

## Vad Claude kan göra

Claude arbetar genom en kurerad uppsättning MCP-verktyg, så du frågar på vanlig svenska och Claude väljer verktyget. Kärnverktygen per rum (alla finns i [MCP-verktygsreferensen](docs/reference/mcp/index.md), på engelska):

- **Start och överblick:** `get_start` öppnar rummet Start, `get_today_brief` för det som är viktigt idag, `search` över dina poster, `list_recent_changes` för vad som ändrats.
- **Arbete:** `get_work_agenda` och `get_work_board`, `list_tasks`, `create_task` och `update_task`, samt steg, projekt och processer, och `link_external_reference_to_task` för ett mejl, en händelse eller ett dokument. Ännu inte släppt: `start_triage_run` och `submit_triage_verdicts` för en granskningskörning, och `get_open_view` för det du har öppet i webbytan.
- **Dagbok:** `write_journal_entry`, `get_journal_day` och `list_journal_entries`, och `set_daily_journal_summary` för dagens sammanfattning.
- **Kontakter:** `list_contacts`, `create_contact` och `get_contact_context`, med länkar till uppgifter och projekt.
- **Kommunikation:** `get_communications` och `get_communication_item`, `save_communication_items` för att notera eller ändra ärenden och `save_communication_draft` för ett svarsutkast.
- **Bibliotek (ännu inte släppt):** `save_to_library`, `list_library` och `search_library`, `save_library_page` för en wikisida och `propose_review_facts` för kort att minnas.
- **Prioriteringar:** `get_priorities` och `set_priorities` (högst tre ändringar per anrop).
- **Inköp:** `get_shopping_list`, `add_shopping_items` och `set_shopping_items_purchased`.
- **AI-steg:** `set_ai_plan` och `get_ai_plan`, `start_ai_step` och `review_ai_step_result`.
- **Automationer och förslag:** `save_automation` gör ett utkast, `start_automation_run` och `record_automation_results` kör det, `list_suggestions` och `decide_suggestions` (högst tre åt gången, när du ber om det) tar hand om det som hittades, och `undo_suggestion` tar tillbaka ett godkännande.
- **Hälsa (ännu inte släppt):** `get_health` och `record_check_in`, som svarar "inte delat" tills du samtycker.
- **Kontroll och minne:** `move_to_trash` och `restore_from_trash`, `list_connections` och `recall_memory` när det valfria minnet är på.

Vissa beslut är bara dina: att godkänna en AI-plan, en automation, en grupp säkra förslag eller (ännu inte släppt) ett
svar i Kommunikation görs i rummet, inte genom ett verktyg som Claude kan anropa. Appen visar servern att beslutet är ditt med en signerad engångsbiljett som
gäller i 15 minuter.

### Appverktyg: Claude i rummet

I värdar som stöder appverktyg (app tools) i MCP-appar, för närvarande Claude på webben och i Claude Desktop, som
förhandsvisning, ger rummet Kommunikation Claude några egna verktyg medan rummet är öppet. Claude kan se vad som är
öppet, öppna ett ärende eller nästa utkast, markera ärenden och byta flik. De ändrar bara vad rummet visar: de kan
inte skriva, godkänna eller skicka, och var och en är något du kunde göra för hand. En värd utan funktionen anropar
dem aldrig, och rummet fungerar likadant. De är på som förval; sätt `SIDEKICK_MCP_APP_TOOLS=false` för att stänga av
dem. Se [MCP-appar](docs/explanation/architecture/mcp-apps.md#app-tools) (på engelska).

## Så ser det ut

Rummen på svenska, som är standardspråket, med påhittade exempeldata i en simulerad värd:

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/work-status-board-dark.png" width="200" alt="Rummet Arbete, statustavlan i mörkt läge, med gruppen Att göra och påhittade uppgifter."><br><strong>Arbete</strong><br>Statustavlan i mörkt läge</td>
    <td align="center" valign="top"><img src="docs/images/rooms/journal-day.png" width="200" alt="Rummet Dagbok med en dag, veckonavigering, en dagssammanfattning och två anteckningar."><br><strong>Dagbok</strong><br>En dag med sammanfattning</td>
    <td align="center" valign="top"><img src="docs/images/rooms/contact.png" width="200" alt="Rummet Kontakter med en påhittad leverantör, roll, organisation och anteckningar."><br><strong>Kontakter</strong><br>En person i sitt sammanhang</td>
    <td align="center" valign="top"><img src="docs/images/rooms/shopping-list.png" width="200" alt="Rummet Inköp med en lista grupperad per butik, avprickningsförlopp och mängder."><br><strong>Inköp</strong><br>En lista per butik</td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/communications-queue.png" width="200" alt="Rummet Kommunikation på en telefon: påhittade ärenden grupperade under Väntar på mig, Väntar på andra och För kännedom."><br><strong>Kommunikation</strong><br>Grupperat efter vems tur det är</td>
    <td align="center" valign="top"><img src="docs/images/rooms/communications-matter.png" width="200" alt="Ett påhittat ärende: titel, kopplad person och projekt, Claudes anteckning, ett svarsutkast och knapparna Senare och Löst."><br><strong>Kommunikation</strong><br>Ett ärende med utkast och kopplingar</td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/priorities-card.png" width="200" alt="Kortet Prioriteringar på svenska, ljust läge, med påhittade poster under Viktigast, Viktigt och Inte nu, och länkmärken."><br><strong>Prioriteringar</strong><br>Tre nivåer, högst tre i varje</td>
  </tr>
  <tr>
    <td align="center" valign="top" colspan="4"><img src="docs/images/rooms/web-workspace-marked.png" width="640" alt="Webbytan i en webbläsare på en dator: agendan i Arbete med fyra påhittade uppgifter markerade, och en rad som säger att Claude kan se vad som är markerat."><br><strong>Webbytan (ännu inte släppt)</strong><br>Uppgifter markerade för Claude, simulerad server</td>
  </tr>
</table>

## Så hänger det ihop

Claude och Android-appen pratar med en och samma Sidekick-server; den valfria webbytan och klockappen (ingen av dem släppt än) använder samma server. Servern tillämpar samma regler för varje anrop och lagrar dina poster i PostgreSQL, med valfritt minne och påminnelser runt omkring. [Så hänger delarna ihop](docs/explanation/overview.sv.md) förklarar varje del, med ett diagram.

## Så byggs Sidekick

Sidekick utvecklas och underhålls av en person, Carl O Mattsson, som styr AI-kodagenter i stället för att skriva applikationskoden för hand. Applikationskoden i det här repot är skriven av agenter i Claude Code.

- **Det människan bestämmer:** vad Sidekick ska göra och för vem, vilka funktioner och arbetsflöden som finns, arkitekturen och dess gränser, hur rummen ska bete sig, kraven på säkerhet och drift, och om ett resultat duger.
- **Det agenterna gör:** läser in sig på den befintliga koden, genomför ändringen, skriver tester och dokumentation och gör om arbetet när en kontroll eller underhållaren säger att det inte håller.
- **Det som håller ihop helheten:** skrivna regler i [AGENTS.md](AGENTS.md), [beslutsloggen](docs/decisions/log.md), strikt typkontroll, lint, tester som vaktar arkitekturens gränser och releasekontroller som slutar i signerade filer.

Kontrollerna fångar vissa sorters fel. De bevisar inte att koden är rätt, och varje rad läses inte av en människa. Underhållaren ansvarar för produktens riktning och för om resultatet uppfyller kraven.

Agenterna bygger Sidekick. De är inte den AI du använder i Sidekick, som är Claude med ditt eget abonnemang eller din egen nyckel.

[Att utveckla Sidekick med AI-agenter](docs/explanation/ai-native-development.sv.md) beskriver arbetssättet, kontrollerna och det som fortfarande är svårt.

## Kör Sidekick

Det finns två sätt. Välj efter var Claude ska köra.

**1. Lokalt på din dator (enklast).** Sidekick och databasen körs i Docker på din egen dator, och du använder det från Claude Desktop via en lokal MCP-server. Allt Sidekick lagrar och kör stannar på din dator.

- Du behöver ingen publik adress, domän, TLS-certifikat eller GitHub-konto, och den här vägen har ingen telefonåtkomst.
- Du behöver Linux eller macOS med Docker (otestat på macOS, se [anteckningarna om macOS](docs/operate/work-laptop/macos.sv.md)) och Claude Desktop.
- Bara för det valfria privata Hindsight-minnet behöver du också adressen till en OpenAI-kompatibel modellserver. Uppsättningen frågar först om du vill slå på minnet; förvalet är nej, och då behövs ingen modellserver.
- Rummen väljer du själv. Det du gör i Claude Desktop delas fortfarande med Claude.
- Guide: [Sidekick på jobbdatorn](docs/start/work-laptop.sv.md) (engelska: [Sidekick on a work laptop](docs/start/work-laptop.md)), startas med `bash tools/work.sh setup`.

**2. Egen server som Claude når på webben och i mobilen.** Du kör Sidekick på en Linux x86_64-dator med Docker Compose, en VPS eller en hemdator som alltid är på. Den här vägen kräver en Claude-plan som stöder egna connectors, en publik HTTPS-adress till servern (en domän eller en tunnel dit; enbart åtkomst i lokalnätet räcker inte) och ett GitHub-konto (används för inloggning). Det är också vägen för Android-appen. Guide: [Första start på en server](docs/start/self-hosted-server.sv.md#första-start).

Sidekick skickar ingen telemetri eller analys; det kontaktar bara de tjänster du själv konfigurerar (GitHub-inloggning, push och modelltjänsterna för det valfria Hindsight-minnet, AI-steg och automationer).

### Mer om den självhostade servern

- **Självhostad server:** [deploy/selfhost/](deploy/selfhost/) börjar med
  `git clone https://github.com/CarlOMattsson/roadlake-sidekick.git`, kopierar sedan `*.example`-filerna,
  genererar dina hemligheter, skapar ägaren och registrerar GitHub-inloggningen före första `up`. Profiler: `vps` (Caddy
  terminerar TLS på din domän) eller ingen (hemma: ordna en egen publik HTTPS-tunnel till `127.0.0.1:8000`).

  Valfria profiler: `tailscale` (publik HTTPS för en hemdator via Tailscale Funnel), `memory` (privat Hindsight),
  `backup` (krypterade ägarexporter, med dagboksfotona), `push` (påminnelser via en härdad egen ntfy) och `ai` (kör
  godkända AI-steg på servern med din egen Anthropic-nyckel); se
  [Compose-profiler och filer](docs/reference/selfhost-profiles.sv.md). `update.sh` kör som standard en torrkörning och verifierar en signerad, digest-låst
  image innan något tillämpas. Backuper omfattar ägarens produktdata, inte en hel serverimage; ta en kopia
  utanför servern. Ännu inte släppt: ett valfritt skript som skickar de krypterade backuperna från servern via rclone eller till en monterad mapp ([backup utanför servern](docs/operate/offsite-backup.sv.md)), och en valfri vakt som säger till när den publika adressen, databasen, en worker eller en backup slutar fungera ([vakten](docs/operate/watchdog.sv.md)). Hur du kopplar Claude till den körande servern står i
  [Anslut Claude](docs/operate/connect-claude.sv.md). Hur du parar Android-appen står i
  [Android-app](docs/operate/pair-android.sv.md).
- **Utvecklare:** Sidekick kan också köras som en lokal stdio-MCP-server för Claude Desktop från en källkodskopia; se steg 4 i [Kör Sidekick lokalt som utvecklare](docs/start/first-contribution.sv.md).
- **Android-appen:** installera den signerade APK:n som ligger i GitHub-releasen, eller
  bygger appen från det här repot (JDK 21, Android SDK 36, Node.js 22.23.4 eller nyare), och parar ihop den med din server; se [Bygg, installera och para ihop Android](docs/operate/pair-android.sv.md).

## Utveckla

Du behöver Python 3.13 med `uv`, Node.js 22 (22.23.4 eller nyare) / npm 10 och Docker (för PostgreSQL).
Alla steg finns i [Kör Sidekick lokalt som utvecklare](docs/start/first-contribution.sv.md):

```bash
git clone https://github.com/CarlOMattsson/roadlake-sidekick.git
cd roadlake-sidekick
[ -f .env ] || cp .env.example .env
uv sync --project backend --all-groups
npm --prefix frontend ci
docker compose -f deploy/compose.dev.yaml up -d db
uv run --project backend yoyo apply --batch \
  --database postgresql+psycopg://sidekick_migrator:sidekick_migrator@127.0.0.1:55440/sidekick migrations
uv run --project backend uvicorn sidekick.api.app:create_app --factory --reload --no-access-log   # från repo-roten
npm --prefix frontend run build:mcp-app   # bygger om den incheckade MCP-appresursen
```

Sidekick är en modulär Python-monolit. De kurerade FastMCP-verktygen och companion-routerna för Android-appen
anropar samma applikationsfall; PostgreSQL äger poster, identitet och varaktiga händelser. Konventionerna för
bidragsgivare och kodagenter finns i [AGENTS.md](AGENTS.md), och hur du rapporterar en bugg eller ett förslag står i
[CONTRIBUTING.sv.md](CONTRIBUTING.sv.md) (pull requests är välkomna, med CLA, men hanteras i begränsad omfattning); kontrollerna finns i [utvecklingsguiden](docs/contribute/development.sv.md). Besluten som koden kallar `D-0xx` finns i
[docs/decisions/log.md](docs/decisions/log.md).

## Säkerhet

Identiteten fastställs av servern, med ägarfiltrering och uttryckliga scopes på varje anrop. Loggar och
spårning innehåller varken användartext eller inloggningsuppgifter. Claude kan läsa det innehåll som
anslutningens scopes tillåter, även dagbokstext; självhosting håller inte innehållet borta från Claude eller
en minnes-/modelleverantör du själv konfigurerar. Checka aldrig in ifyllda `.env`-filer eller hemligheter.
Sårbarheter rapporteras privat, enligt [SECURITY.sv.md](SECURITY.sv.md).

## Licens

Sidekick är **source available**, inte öppen källkod. Det licensieras under **Roadlake Sidekick Source Available
License**, som är Sustainable Use License 1.0 med Roadlake Sidekick Additional Terms. Det bindande licensvillkoret (på
engelska) står i [LICENSE.md](LICENSE.md); den här sammanfattningen är inte licensen, utan texten gäller.

- Du får använda och ändra det för din egen interna verksamhet eller för icke-kommersiellt och personligt bruk, och
  sprida det kostnadsfritt för icke-kommersiella ändamål.
- Du får betala en konsult eller byrå för att installera, anpassa och sköta det på din egen installation, men ingen får
  sälja det eller erbjuda det som hostad tjänst.
- En licensnyckel är valfri och verifieras offline. Den behövs aldrig för att utöva en rättighet enligt licensen, men utan
  giltig nyckel visar programvaran en obetald-notis, och en giltig nyckel tar bort den. Notisen får inte tas bort eller
  döljas, och nyckelkontrollen får inte kringgås.

Operatörer sparar en nyckel med `python -m sidekick.license.cli set` och kontrollerar den med
`python -m sidekick.license.cli show`. Hur nycklar verifieras står i [Ange en licensnyckel](docs/operate/license-key.sv.md#så-kontrolleras-nyckeln);
licensen på vanlig svenska och de planerade priserna finns i [Licens, licensnyckel och pris](docs/explanation/licensing.sv.md).
Tredjepartskomponenter behåller sina egna licenser; de förtecknas i [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (på engelska).
