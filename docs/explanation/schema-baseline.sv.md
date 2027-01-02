# Schemabaslinjen 0.1.0

[English](schema-baseline.md)

<!-- description: Sidekick 0.1.0 skapar databasen från en enda baslinje. Vad det betyder för nya installationer och varför äldre inte uppgraderas på plats. -->

Sidekick 0.1.0 skapar databasen från en enda baslinje. Här står vad det betyder för nya installationer och varför äldre installationer inte uppgraderas på plats.

## Vad baslinjen är

Katalogen `migrations/` börjar med `100_schema_baseline_0_1_0.py`. Den skapar hela schemat i en tom databas: tabeller,
villkor, index, behörigheter och standardbehörigheter, med Sidekicks namn på schema, roller och databas (`sidekick`,
`sidekick_owner`, `sidekick_migrator`, `sidekick_app`). Nya migreringar numreras från `106_`, eftersom `101` till `105` är upptagna av den invikta kedjan i äldre databasers migreringslogg.

- Den skapar schemat i en tom databas. I en databas som redan har ett `sidekick`-schema skapar den ingenting: den
  känner antingen igen eller uppgraderar databasen (se nästa avsnitt) eller vägrar med ett meddelande och ändrar ingenting.
- Den kan inte rullas tillbaka: det skulle ta bort varje ägartabell. Vägen tillbaka är en säkerhetskopia.
- Kedjan den ersätter levereras inte.
- Tabellerna för funktioner som togs bort före 0.1.0 (den tidigare inbyggda chatten, livesamtal med röst,
  agentkörningen, assistentens autonomiinställning och inställningarna för den avvecklade skrivbordsappen) skapas inte.
- Resterna av den borttagna webbinloggningen (tabellen `sessions` och kolumnen `users.password_hash`) skapas inte
  heller.

## Den invikta utvecklingskedjan

Före första releasen byggdes schemat av `100_baseline_0_1_0` följd av fem migreringar: `101` (två index på `tasks`),
`102` (händelseloggen och aktivitetsprojektionen blev append-only för appens roll), `103` (raderingsrätt på `domains`
och `processes`), `104` (`audit_events.source`) och `105_drop_sessions_and_password_hash` (inloggningsresterna). De
viktes in i den här baslinjen, som alltså bygger det schema de slutade i; ett test binder det till det incheckade
fingeravtrycket. De gamla filerna levereras inte, men en installation, ägarens, hade tillämpat dem.

Baslinjen avgör utifrån databasens egen bokföring (`public._yoyo_migration`):

| Databas | Vad baslinjen gör |
| --- | --- |
| Inget `sidekick`-schema | Skapar schemat. |
| `sidekick`-schema och `105_drop_sessions_and_password_hash` tillämpad | Ingenting: schemat är redan detta. yoyo bokför baslinjen som tillämpad; ingen tabell, rad eller behörighet rörs. |
| `sidekick`-schema och ett prefix av kedjan tillämpat (`100_baseline_0_1_0`, eller den och `101` till `104`, i ordning) | Kör exakt de saknade stegens satser, ordagrant från de invikta migreringarna, i samma transaktion, och därefter samma kontroller som ovan; vid fel rullas allt tillbaka. Bara baslinjen bokförs; de id:n som redan finns står kvar. |
| Allt annat: ett hål i kedjan, ett okänt id eller inget id alls | Vägrar med de tillämpade id:na och vad som ska göras, ändrar ingenting och bokför ingenting. |

En databas som stod på `102` när kedjan viktes in får satserna från `103`, `104` och `105` (raderingsrätter,
`audit_events.source`, borttagning av `sessions` och `users.password_hash`, vilket tar bort eventuella kvarvarande
sessioner och lösenordshashar) och behåller all övrig data. En databas som vägras byggs om från en tom databas med
en återställning via `sidekick-backup import`. Exporter och säkerhetskopior stämplade med något av de gamla id:na
godtas fortfarande av importen.

## Migrering 106: de avvecklade automationstabellerna

`106_drop_retired_automation_tables.py` tar bort `assistant_automation_policies`, `assistant_automation_control`,
`assistant_automation_runs` och `assistant_task_review_findings`, som baslinjen fortfarande skapar (installationer har
redan kört den, så den ändras inte). Inget skriver eller läser dem längre, så de är tomma. Migreringen vägrar, med
tabellen utpekad och utan ändringar, om någon av dem innehåller en rad, och den kan inte rullas tillbaka. Kolumnen
`domain_events.automation_run_id` och huvudbokens typ `automation_run` finns kvar. Ägarexporten tappade också de fyra
samlingarna (format 5); en export i format 4 läses fortfarande, och vägras om någon av de samlingarna inte är tom.

## Migrering 107: taggar på kontakter och dagboksposter

`107_contact_and_journal_entry_tags.py` är en additiv (expand) migrering. Den skapar länktabellerna `contact_tags` och
`journal_entry_tags`, formade som `task_tags`: en rad per tagg och post, där taggen och posten har samma ägare
(sammansatta främmande nycklar) och försvinner med någon av dem. Taggordlistan `work_tags` delas av alla sorters poster.
En återrullning tar bara bort de två länktabellerna. Ägarexporten bär dem som två nya samlingar (format 6); en export i
format 5 har inga och återställs utan taggar.

## Migrering 108: glömda fakta

`108_memory_forgotten_facts.py` är en additiv (expand) migrering för att glömma ett enskilt minnesfaktum. Den skapar
`memory_forgotten_facts` (en rad per påstående som ägaren bett Sidekick sluta använda, med bara en saltad kontrollsumma av
det normaliserade påståendet och aldrig dess text) och `memory_forgotten_units` (de faktaid hos minnestjänsten som bär ett
sådant påstående, och hur långt döljandet har kommit: avstämningspassets kö). En enhet kan bara höra till en ägares
påstående och källrad (sammansatta främmande nycklar, vilket krävde en unik nyckel på `memory_sources (id, owner_id)`).
Den lägger också till den nullbara `memory_settings.forget_salt`, ägarens salt för kontrollsumman. Återställning tar bort
de två tabellerna, kolumnen och nyckeln, vilket kastar alla glömda påståenden som gjorts sedan dess; ingen post eller
inställning rörs. Ägarexporten tar ännu inte med de nya tabellerna eller saltet.

## Migrering 109: när en uppgift senast gicks igenom

`109_task_last_reviewed_at.py` är en additiv (expand) migrering. Den lägger till den nullbara `tasks.last_reviewed_at`,
tidpunkten då ett beslut i en genomgång senast rörde uppgiften; befintliga uppgifter räknas som aldrig genomgångna. En
återrullning tar bara bort den kolumnen. Ägarexporten bär den på varje uppgiftsrad (format 7); en export i format 6 har
ingen sådan kolumn, och dess uppgifter återställs som aldrig genomgångna.

## Migrering 110: en uppgift som ambition

`110_task_ambition.py` är en additiv (expand) migrering. Den lägger till den nullbara `tasks.ambition_since`,
tidpunkten då ägaren valde att ha uppgiften som en ambition: synlig, men aldrig daterad, genomgången eller påmind om.
Befintliga uppgifter räknas som vanliga uppgifter. En återrullning tar bara bort den kolumnen, så varje ambition blir
en vanlig odaterad uppgift. Ägarexporten bär den på varje uppgiftsrad (format 7, som släpps första gången med den
kolumnen); en export i format 6 har ingen sådan kolumn, och dess uppgifter återställs som vanliga uppgifter.

## Migrering 111: webhook-token

`111_webhook_tokens.py` är en additiv (expand) migrering. Den lägger till `webhook_tokens`, en rad per hem- eller
telefonautomation: tokens nyckelade avtryck, dess stängda uppsättning webhook-scopes, en hastighetsgräns, en utgångstid
och en återkallelsetid. Programrollen får läsa, lägga till och ändra men inte radera. En återrullning släpper tabellen,
vilket återkallar alla webhook-token.

## Migrering 112: AI-steg

`112_ai_steps.py` är en additiv (expand) migrering för steg som Claude Code får köra. Den lägger till
`tasks.ai_possible_since` (markeringen), `tasks.ai_plan_digest` och `tasks.ai_plan_approved_at` (den godkända planen, båda
satta eller båda NULL) och `tasks.ai_task_cap_microusd` (utgiftstaket, NULL för instansens förval). Den lägger till
`steps.performer`, som är `owner` för alla befintliga steg, och `steps.ai_spec`, som bara ett AI-steg bär. Den nya tabellen
`ai_step_runs` håller en rad per försök. Applikationsrollen får läsa, lägga till och uppdatera den men inte radera: migreringen
återkallar DELETE, eftersom standardbehörigheterna annars skulle ge den. En rad försvinner bara tillsammans med sitt steg
eller sin uppgift när de raderas för gott. En återrullning tar bort kolumnerna och tabellen, vilket bara förlorar AI-datan.
Ägarexporten bär dessa kolumner och samlingen `ai_step_runs` (format 8); en export i format 7 har ingen av dem och
återställer sina steg som ägarens egna.

## Migrering 113: serverköns index

`113_ai_server_queue.py` är en rent additiv (expand) migrering. Den lägger till ett partiellt index,
`ix_ai_step_runs_server_queue`, på `ai_step_runs (lease_until)` för serverkörningar, så att AI-workern snabbt hittar köade och
avstannade körningar. Inga data flyttas och inga behörigheter ändras. En återrullning släpper indexet.

## Migrering 114: kostnader för raderade körningar

`114_ai_erased_run_costs.py` är en additiv (expand) migrering. En körning lämnar `ai_step_runs` tillsammans med sitt steg
eller sin uppgift när de raderas permanent, så månadstaket och dagsgränsen för starter skulle glömma vad den kostade. Den
nya tabellen `ai_erased_run_costs` behåller per raderad körning bara identifierare och siffror: körningen, dess ägare och
uppgift, körsätt, kostnadskälla, kostnaden (plus en reservation som ännu hölls) och skapandetid. En `BEFORE DELETE`-trigger
på `ai_step_runs` skriver raden genom en funktion som körs med schemaägarens rättigheter, så applikationsrollen får bara
läsa tabellen. När ägarens konto självt raderas skriver triggern ingenting, och främmande nyckeln tar bort de rader som
redan sparats. En återrullning släpper triggern, funktionen och tabellen, vilket bara förlorar de kostnaderna. Ägarexporten
innehåller inte tabellen.

## Migrering 115: en kontakts Slack-profil

`115_contact_slack_profile.py` är en additiv (expand) migrering. Den lägger till den nullbara `contacts.slack`, den
normaliserade länken till kontaktens Slack-profil (`https://<arbetsyta>.slack.com/team/<medlems-id>`), som programmet
kontrollerar innan den lagras. Befintliga kontakter läses som utan Slack-profil. Ägarexporten bär den i varje kontaktrad
(format 8, som ännu inte hade getts ut); en export i format 7 saknar kolumnen och dess kontakter återställs utan
Slack-profil. En återrullning släpper kolumnen, vilket bara förlorar de länkar som lagts in sedan dess.

## Migrering 116: automationer

`116_automations.py` är en additiv (expand) migrering. Den lägger till sex tabeller för automationer: `automations`
(ägarens register: instruktion, tillåtna effekter, schema, godkännande, en utgiftsgräns på en US-dollar per körning som
förval och `model_tier`, `standard` eller `strong`), `automation_runs` (en rad per försök vid ett tillfälle, också
serverkörarens kö; ett försök per tillfälle är aktivt åt gången), `automation_datapoints` (fakta som en körning läste,
aldrig åtgärder), `automation_suggestions` (beslutskort), `automation_checks` (en rad per oberoende kontroll, koder ur
en sluten mängd och ingen fri text) och `automation_report_cursors`. Definitionens digest (`spec_digest`, som omfattar
`model_tier`) räknas av applikationen. Applikationsrollen får läsa, lägga till och ändra raderna men inte radera
något, och `automation_checks` är bara-tillägg; en rad försvinner först med ägarens konto, genom främmande nycklar. Ingen
data flyttas. En återställning släpper de sex tabellerna och förlorar bara automationsdata. Ägarexporten bär ännu inte
tabellerna.

## Migrering 117: fotometadata

`117_journal_attachments.py` är en additiv (expand) migrering. Den lägger till `journal_attachments`, en rad per foto på
en dagboksanteckning eller en dagboksdag: typen (JPEG eller WebP), storleken i byte (högst 4 MiB), måtten (högst 4096
px), SHA-256-avtrycken för den lagrade filen och dess miniatyr, valfri alternativtext med vem som skrev den (`you` eller
`claude`), tidpunkten då fotot togs när klienten skickade den, och positionen. Ett foto hör till exakt en av en
anteckning (`entry_id`) eller en dag (`journal_date`); CHECK-villkor håller alla gränser, så databasen vägrar en rad som
programmet aldrig borde skriva. Själva bytena ligger inte i PostgreSQL. Till skillnad från `journal_entries` har
programrollen `DELETE` på tabellen, eftersom ett foto kan raderas ur papperskorgen; den har inga DDL-rättigheter och
inget `TRUNCATE`. En rad försvinner med sin ägare eller anteckning via främmande nycklar. Fotots papperskorgsslag är
`journal_attachment`; foton går aldrig till minnet. Ägarexporten bär tabellen från exportformat 10. En återrullning släpper
tabellen, vilket bara förlorar fotometadatan.

## Migrering 124: fotodetaljer

`124_journal_attachment_details.py` är en additiv (expand) migrering. Den lägger till fem nullbara kolumner i
`journal_attachments`: platsen där fotot togs (`location_lat`, `location_lon` och ett valfritt `location_name`),
`camera` och filens `orientation` (1 till 8). Klienten läser dem ur filen innan den krymper den och skickar dem som fält,
eftersom den lagrade filen inte bär någon metadata; tidpunkten är den befintliga `taken_at`. CHECK-villkor håller
gränserna: giltiga grader, båda koordinaterna eller ingen, ortnamn bara med koordinater, ingen tom text och en riktig
orientering. Ägaren kan ändra eller ta bort varje fält, och inget av dem går till minnet. Ett foto som lagrades före
migreringen behåller alla värden och läses som ett foto utan plats, kamera eller orientering. En återrullning släpper de
fem kolumnerna, vilket bara förlorar de detaljer som angetts sedan dess.

## Migrering 121: repetition

`121_review.py` är en additiv (expand) migrering. Den lägger till tre tabeller: `review_settings` (en rad per ägare,
skrivs vid första användningen; repetition är av tills ägaren slår på den), `review_cards` (ett kort per kontakt eller
biblioteksfakta, utan kopia av det kortet frågar om och med ett cachat schema) och `review_log` (en rad per svar, den
auktoritativa källan som varje schema viks fram ur). Exakt den nyckel som hör till kortets sort är satt, en källa har
högst ett kort, och ett svar bär en klientnyckel så att en återspelning från en telefon som var offline inte skriver
något två gånger. Ett kort pekar ut en biblioteksfakta utan främmande nyckel tills tabellen för biblioteksfakta finns.
Programrollen får läsa, lägga till och ändra inställningarna, göra allt fyra på korten och bara läsa och lägga till i
loggen: ett svar ändras eller raderas aldrig av den, och försvinner först med sitt kort eller med ägarens konto, genom
de främmande nycklarna. En återställning av migreringen tar bort de tre tabellerna, vilket bara förlorar
repetitionsdata. Ägarexporten bär alla tre som samlingar (format 11); en export av ett tidigare format har ingen av dem
och återställer ingen repetition. `sidekick-owner-export restore --refold` viker varje återställt korts svar igen och
rapporterar de kort vars lagrade schema skiljer sig.

## Migrering 123: klara samtal

`123_ready_conversations.py` är en additiv (expand) migrering. Den lägger till två tabeller: `ready_conversations` (en
stående uppmaning till ägarens Claude: en titel, en sort, ägarens egen instruktion, upp till tio ingredienser ur en
sluten mängd, en kadens och ett tillstånd som aktiv, pausad eller arkiverad) och `ready_conversation_days` (en rad per
samtal och kalenderdag när det hoppades över, startades eller ett överhoppande ångrades; ingen rad betyder att inget hände
den dagen). Ingredienser, sort och tillstånd är stängda av CHECK-villkor, och en dagrad pekar ut ett samtal hos samma ägare
med en sammansatt främmande nyckel. Ett sammandrag lagras aldrig: att starta ett samtal läser ägarens poster just då.
Programrollen får läsa, lägga till och ändra samtalen (den arkiverar och pausar, men raderar aldrig) och får läsa, lägga
till, ändra och radera dagraderna, som den rensar när de blivit 60 dagar gamla; båda tabellerna försvinner med ägarens
konto genom de främmande nycklarna. En återställning av migreringen tar bort de två tabellerna, vilket bara förlorar
samtalen och deras dagmarkeringar. Ägarexporten bär samtalen som en samling (format 12); dagmarkeringarna är tillfälliga
och exporteras inte, så ett återställt samtal börjar med varje dag öppen. En export av ett tidigare format har inga samtal
och återställer inga.

## Migrering 125: kommunikation

`125_communications.py` är en additiv (expand) migrering. Den lägger till två tabeller: `communication_items` (en rad per
ärende som ägaren följer på andra ställen: en kort titel, en arbetsanteckning med ägarens eller Claudes egna ord och aldrig
inklistrad meddelandetext, vem som ska agera, ett tillstånd som öppet, uppskjutet eller löst, och valfria länkar till en
kontakt, ett projekt och en uppgift) och `communication_drafts` (svaret som skrivs för ett ärende; högst ett utkast per
ärende är öppet, genom ett partiellt unikt index, och ett avbrutet utkast stängs och finns kvar som rad). Längd på titel
och mottagaretikett, versionen och att `deferred_until` och `resolved_at` stämmer med tillståndet hålls av CHECK-villkor;
värdemängderna för lägen finns i applikationen. En länk till en kontakt, ett projekt eller en uppgift är en sammansatt
främmande nyckel med ägaren, så ett ärende kan inte peka på en annan ägares post, och den sätts till NULL när posten
raderas. Ett utkast raderas med sitt ärende, och båda tabellerna försvinner med ägarens konto genom de främmande
nycklarna. Programrollen får läsa, lägga till, ändra och radera båda tabellerna (ett ärende läggs först i papperskorgen
och raderas först därifrån). En återställning av migreringen tar bort de två tabellerna, vilket bara förlorar de ärenden
och utkast som skrivits efter migreringen.

## Migrering 126: Slack- och Microsoft-referenser

`126_external_reference_slack_microsoft.py` är en additiv (expand) migrering. Den vidgar villkoret
`external_references_provider_check` så att en extern referens kan ange leverantörerna `slack` och `microsoft` vid sidan
av Google och `other`. Ingen tabell, kolumn, rad eller behörighet ändras; vilka värdar en länk får använda och vilka slag
som passar varje leverantör finns kvar i applikationen. En återställning av migreringen återinför det smalare villkoret
och misslyckas så länge det finns en referens med någon av de nya leverantörerna, så de tas bort eller ändras först.

## Migrering 127: kommunikationens källor

`127_communications_sources.py` är en additiv (expand) migrering. Ett ärende får veta var det hör hemma (slag,
kontoetikett, pekare till tråden), när det senast kontrollerades och hur det löstes. Den lägger till
`communication_reviews`, vad Claude har tittat på, utan meddelandetext, och `communication_source_context`, den enda
platsen där källtext får ligga: en `UNLOGGED`-tabell vars rader lever högst 24 timmar och aldrig exporteras. En
återrullning släpper kolumnerna och tabellerna, vilket bara förlorar det som skrivits sedan dess.

## Migrering 128: prioriteringar

`128_priorities.py` är en additiv (expand) migrering. Den lägger till tre tabeller. `priority_boards` har en rad per
ägare: tavlans version, så att varje skrivning anger den version den läste, och när ägaren senast ändrade eller
bekräftade den. `priorities` har en rad per period en prioritering gällde: en kort titel, en valfri anteckning och en
valfri tolkning på en rad (vad assistenten läser in i posten), i ägarens eller Claudes egna ord, en nivå av högst,
viktigt eller inte nu, och en plats 1 till 3 i nivån. `priority_links` håller en prioriterings länkar till ett område, ett
projekt, en process eller en kontakt: ingen eller upp till tre. En rad gäller så länge `active_until` är tomt; att
avsluta en prioritering (ta bort den, flytta den till en annan nivå, byta länk) stänger raden med en orsak (en stängd rad
måste ha en) och öppnar en ny, så tabellen är också historiken.

Två gränser är databasregler. Gränsen på tre per nivå: ett CHECK-villkor håller platsen till 1 till 3 och ett
uteslutningsvillkor, `uq_priorities_active_slot`, tillåter en gällande rad per ägare, nivå och plats. Det är
uppskjutbart (initialt omedelbart) och kontrolleras vid slutet av varje sats, så en sats kan byta plats på två rader;
en omsortering i flera satser skjuter först upp det med `SET CONSTRAINTS`. Gränsen på tre länkar per prioritering:
`priority_links` har primärnyckeln `(priority_id, position)` med `position` 1 till 3, så en fjärde länk saknar ledig
plats. Varje länkrad pekar på exakt en post (ett CHECK-villkor över de fyra kolumnerna `domain_id`, `project_id`,
`process_id` och `contact_id`) och har en `status` som är `unverified` (föreslagen av assistenten, ett antagande) eller
`verified` (bekräftad av ägaren); bara statusen ändras efter att raden skrivits.

Varje länk är en sammansatt främmande nyckel med ägaren, både till prioriteringen och till posten, så en prioritering kan
inte peka på en annan ägares post. De främmande nycklarna kaskaderar: när en länkad post raderas försvinner bara den
länkraden och prioriteringen finns kvar som fri text; prioriteringarna och deras länkar försvinner med ägarens konto.
Applikationsrollen får läsa, infoga och uppdatera alla tre tabellerna men inte radera: en prioritering avslutas, den
raderas aldrig. En återställning av migreringen tar bort de tre tabellerna, vilket bara förlorar de prioriteringar som
skrivits efter migreringen. Texten i en prioritering är ägarens egen och loggas, granskas och läses aldrig in i minnet.

## Migrering 129: läsbiblioteket

`129_library.py` är en additiv (expand) migrering. Den lägger till sju tabeller. `library_items` är en sparad källa: en
titel, en valfri adress (hämtas aldrig av servern, med en kontrollsumma av den normaliserade formen så att en
källa utanför papperskorgen per ägare har den), en inklistrad fångst som väntar på bearbetning eller den bearbetade,
neutraliserade texten, och vad ägaren säger om sin läsning (`added`, `skimmed` eller `read`, med tider). Om en källa är
memorerad lagras aldrig; det räknas fram ur schemat för dess kort. `library_pages` är wikin, en sida per ämne med titeln som
nyckel för `[[Titel]]`-länkar, `library_page_revisions` bevarar vad en sida sa tidigare och `library_item_pages` säger
vilka källor som hör till vilken sida. `library_facts` håller korta fråge- och svarspar som Claude föreslår och ägaren
godkänner eller avvisar; deras text ändras aldrig. `library_vault_files` är förteckningen över Obsidian-mappen, härledd
och återskapad ur filerna, och `library_settings` är en rad per ägare där biblioteket och speglingen är av tills ägaren
slår på dem.

`review_cards.library_fact_id`, som migrering 121 lämnade utan främmande nyckel, pekar nu på `library_facts`, så ett
raderat faktum tar sitt kort och sina svar med sig. Varje länk är en sammansatt främmande nyckel med ägaren, så en rad
kan inte peka på en annan ägares post, och raderna försvinner med ägarens konto. Applikationsrollen får läsa, infoga,
uppdatera och radera, utom att den aldrig raderar `library_settings` och aldrig uppdaterar en sidrevision eller en
länk mellan källa och sida. En återställning av migreringen tar bort tabellerna och korten för bibliotekets fakta, vilket
bara förlorar det biblioteket håller. Ägarexporten bär allt utom förteckningen över mappen (format 16).

## Migrering 130: repetitionspåminnelsen

`130_push_review_reminders.py` låter en pushpåminnelse vara av typen `review`: `push_reminders` får ett valfritt antal,
`review_due`, och CHECK-villkoren för typ och form får en gren för det, så att den dagliga påminnelsen om repetition bär
ett antal och ingen titel. Högst en påminnelse per ägare och dag garanteras av databasen genom det befintliga unika
`(user_id, dedup_key)`. Migreringen är märkt `contract` eftersom den ersätter två CHECK-villkor; den föregående
avbildningen fungerar fortfarande på resultatet. En återställning tar först bort repetitionspåminnelserna.

## Migrering 131: en klockas förfrågan om parkoppling

`131_companion_pairing_requests.py` är en additiv (expand) migrering. Den lägger till två tabeller.
`companion_pairing_window` har högst en rad: för vem och till när, högst 10 minuter, ägaren har öppnat servern för
förfrågningar. `companion_pairing_requests` har en rad per enhet som frågade medan fönstret var öppet: namnet enheten ger
sig själv (högst 40 vanliga ASCII-tecken) och nycklade kontrollsummor av dess hemlighet och korta kod. Varken hemligheten
eller koden lagras, och det finns ingen kolumn för rättigheter. En godkänd förfrågan pekar på en vanlig rad i
`companion_pairings`.

När fönstret öppnas igen raderas alla förfrågningar. Programrollen får läsa, lägga till och ändra fönstret. På
förfrågningarna får den läsa, lägga till och radera, och ändra bara `approved_at` och `pairing_id`, så det en enhet har
skickat kan inte ändras efteråt. Ingen av tabellerna exporteras. En återställning av migreringen tar bort de två
tabellerna; en enhet som redan är kopplad behåller sin inloggning.

## Migrering 132: leveranser av svar

`132_communication_deliveries.py` är en additiv (expand) migrering. Sidekick skickar aldrig något meddelande: det sparar
exakt vilket svar ägaren godkände och vad det får veta om hur det gick. `communication_drafts` får uppgifter om vart
svaret ska (tjänsten, kontot, högst 20 mottagare, ett ämne och en pekare till meddelandet det besvarar), ägarens
godkännande (en kontrollsumma av allt som skulle skickas och när godkännandet gavs) och när texten i ett skickat svar
rensades. Den nya tabellen `communication_deliveries` har en rad per försök att skicka ett godkänt utkast: kontrollsumman
det gjordes på, klienten som tog det, när, och utfallet väntar, skickat, misslyckat eller okänt, med vad rapporten
bygger på och en felkod eller en pekare till det skickade meddelandet. Den innehåller aldrig något av texten.

Ett partiellt unikt index tillåter ett försök per utkast som inte har misslyckats, så ett försök med okänt utfall
blockerar nästa tills någon har kontrollerat källan. Två triggers håller de regler som jämför en rad med hur den var,
också för applikationsrollen: ett utkast blir godkänt bara från granskning, ett godkännande och allt det omfattar skrivs
inte om medan det gäller eller efter att svaret skickats, ett försök startar bara på ett godkännande av samma
kontrollsumma som är högst 24 timmar gammalt och med en starttid inom fem minuter från databasens klocka, och utfallen
skickat och misslyckat är slutgiltiga. Applikationsrollen får läsa och lägga till försök och uppdatera deras utfall och
kontrollsumma, inget annat, och får inte radera något: ett försök försvinner med sitt utkast, sitt ärende eller ägarens
konto.

En återställning av migreringen tar bort tabellen, triggrarna och de nya kolumnerna, vilket förlorar mottagarna,
godkännandena och de misslyckade försöken; ett utkast efter granskningen väntar på granskning igen. Återställningen
vägrar köra medan något försök är skickat, okänt eller väntar, eftersom den enda uppgiften om att ett svar gått iväg,
eller kan ha gjort det, då skulle försvinna. Ägarexporten innehåller de nya kolumnerna och försöken (format 17). En
återläsning tar aldrig med ett godkännande, eftersom två instanser inte får skicka på samma godkännande, och en leverans
som pågick återläses med okänt utfall.

## Migrering 133: ett svar som ändrats

`133_review_log_supersedes.py` är en additiv (expand) migrering. `review_log` får `supersedes`, som pekar ut svaret som
det här svaret ersätter. Ägaren kan ändra det senaste svaret på ett kort, samma dag som det gavs. Loggen får fortfarande
bara nya rader: ändringen är en ny rad, och den ersatta raden ligger kvar som den skrevs men räknas ingenstans, varken i
kortets schema eller i dagens svar. Ett unikt villkor gör att ett svar ersätts högst en gång, och en sammansatt främmande
nyckel håller ersättningen till samma kort och ägare. Inga behörigheter ändras.

En återställning av migreringen raderar de ersatta raderna och tar bort kolumnen, så att ett ersatt svar inte räknas igen
bredvid sin ersättning. Ägarexporten innehåller kolumnen (format 18), och en återläsning skriver ett ersatt svar före det
som ersätter det.

## Migrering 134: vad ett steg var innan det blev klart

`134_step_status_before_completion.py` är en additiv (expand) migrering. `steps` får den nullbara
`status_before_completion`, den status (att göra, pågående eller blockerat) steget hade när det bockades av. Ett klart steg
blev tidigare alltid "att göra" igen, oavsett vad det varit, både vid Ångra och när uppgiften det hör till öppnades igen;
nu får varje steg tillbaka sin egen status, och ett steg utan notering (alla steg som blev klara före migreringen) öppnas
fortfarande som "att göra". Kolumnen töms när steget öppnas. Inga behörigheter ändras.

En återställning av migreringen tar bort kolumnen, vilket glömmer de tidigare statusarna hos de steg som är klara just då.
Ägarexporten utelämnar kolumnen (exportformatet är oförändrat): ett återläst steg öppnas som "att göra".

## Migrering 135 och 136: ett godkännande som en ändring tog bort

`135_draft_approval_withdrawn.py` och `136_draft_withdrawn_recipients.py` är additiva (expand) migreringar. De lägger
till nullbara kolumner i `communication_drafts` som säger när en ändring tog bort godkännandet av ett svar, vilka delar
som ändrades och vilka mottagare som lades till eller togs bort. En återrullning glömmer de spåren.

## Migrering 137: bilagor och utkast hos tjänsten

`137_communication_attachments.py` lägger till `delivery_mode` och `attachments` (filnamn, typ, storlek och
kontrollsumma, aldrig en fil) på svar och `drafted_at` på leveranser, och vidgar kontrollerna till det nya tillståndet
och utfallet. Den är märkt `contract` eftersom den byter ut villkor. Kör inte enbart en äldre avbild när de värdena
används: den känner inte till dem. Återrullningen vägrar köra så länge ett svar har bilagor eller ska lämnas som utkast,
eller en leverans har lämnats som utkast, så migreringen är enkelriktad i praktiken. Se [Uppdatera](../operate/update.sv.md).

## Migrering 138 till 141: prioriteringar i automationer, dagens tempo och hälsodata

`138_automation_reads_priorities.py` lägger till `automations.reads_priorities`, falsk för varje befintlig automation, så
att ett godkännande som gäller fortsätter att gälla. `139_day_pace.py` lägger till `day_pace`, dagens tempo, högst en rad
per ägare och utelämnad ur ägarexporten och varje databasdump. `140_health_data.py` lägger till sex tabeller för
samtycken, dagsvärden, incheckningssvar och noteringen om raderingar, utan främmande nyckel till något annat
([ADR-018](../decisions/adr/ADR-018-health-data-boundary.md), på engelska). `141_audit_communication_turn_index.py`
lägger till ett partiellt index för läsningen av Kommunikation. Alla fyra är additiva (expand). En återrullning av 140
förlorar all hälsodata och dess samtycken.

## Migrering 142: granskningskörningar

`142_triage_runs.py` är en additiv (expand) migrering med tre tabeller: `triage_runs`, `triage_items` och
`triage_decisions`. De håller de avgöranden en AI föreslår om uppgifter tills ägaren har beslutat. Applikationsrollen
får läsa, lägga till och uppdatera men inte radera. Automationsarbetaren tömmer text, länkar och pass 30 dagar efter att
en körning avslutats; koder och digester finns kvar så länge uppgiften finns. Tabellerna ingår inte i ägarexporten. En
återrullning tar bort de tre tabellerna. Granskningsverktygen och granskningen i apparna använder dem.

## Migrering 143: webbläsarsessioner

`143_web_sessions.py` låter en webbläsare logga in i webbytan (sessioner och oanvända inloggningskoder är rader i
`personal_access_tokens` med egna syften) och lägger till `triage_decisions.surface`. Den är märkt `contract` eftersom den
byter ett villkor mot ett vidare; den föregående avbilden fungerar fortfarande mot resultatet. En återrullning raderar
webbläsarsessionerna och koderna.

## Migrering 144: flyttbara uppgifter

`144_task_flexible.py` är en additiv (expand) migrering. `tasks` får den nullbara `flexible`: sant när ägaren har sagt att
uppgiften får flyttas en lugnare dag, falskt när den ligger fast, null när det är okänt, vilket alla befintliga uppgifter
är. Ägarexporten bär kolumnen (format 22); en uppgift från en äldre export återläses som okänd. Inga behörigheter ändras.
En återrullning tar bort kolumnen och därmed markeringarna.

## Migrering 145: vad webbytan har öppet

`145_web_open_view.py` är en additiv (expand) migrering med en tabell, `web_open_views`: högst en rad per webbsession
med ett rum, en sorts vy, id för högst en öppen post och högst 25 markerade uppgifts-id:n. Applikationsrollen får läsa,
lägga till, ändra och ta bort. En ny rapport skriver över raden, och den försvinner när sessionen rensas eller
återkallas. Automationsarbetaren tar bort en rad som inte setts på fem minuter. Tabellen ingår inte i ägarexporten.
Att backa den tar bort tabellen, vilket som mest förlorar vad som är öppet just då.

## Ändra schemat: det incheckade fingeravtrycket

`backend/tests/fixtures/baseline-catalogue.json` är schemats fingeravtryck: efter `yoyo apply` på en tom databas de
sorterade raderna ur `pg_catalog` för tabeller, kolumner (typ, nullbarhet, standardvärde), villkor, index, funktioner,
triggers, policyer, ägare, behörigheter och standardbehörigheter, utan OID:er. Testet
`test_a_fresh_install_matches_the_checked_in_schema_fingerprint` (`backend/tests/integration/test_migration_baseline.py`)
misslyckas med en diff över de rader som skiljer när en migrering ändrar schemat utan fingeravtrycket. En migrering
som ändrar schemat checkar därför in den omgenererade filen i samma commit:

```
eval "$(bash tools/test-db-pool.sh env N)"
cd backend && .venv/bin/python -c "import json; \
    from tests.integration import test_migration_baseline as m; \
    m._reset_schema(); m._apply(m.MIGRATIONS_PATH); \
    m.SNAPSHOT_PATH.write_text(json.dumps(m._snapshot(), indent=0, \
    ensure_ascii=False, sort_keys=True) + '\\n', encoding='utf-8')"
git diff tests/fixtures/baseline-catalogue.json   # granska: exakt den avsedda ändringen
```

Allt som MCP-apparna och Android-appen använder finns i baslinjen: uppgifter, projekt, domäner, steg, dagboken,
kontakter, inköpslistor, minnesbokföring, aktivitetsloggen och automation, push, licensen och token.

## Andra driftsättningar

En driftsättning med egna skript gör likadant: börja från en tom databas, kör `yoyo apply` med migrerarrollen
(baslinjen `100_schema_baseline_0_1_0.py` och de numrerade migreringarna efter den, i ordning), skapa ägaren och importera. Inget behöver markeras eller lagas för hand.
