# Öppna biblioteket i Obsidian

[English](library-vault.md)

<!-- description: Spegla ditt läsbibliotek till ett Obsidian-valv, spara webbsidor med Obsidian Web Clipper och synka mappen till telefonen. -->

Sidekick kan skriva ditt läsbibliotek som Markdown-filer till en mapp i ett Obsidian-valv, och spara de webbsidor du klipper in i mappen. Båda är avstängda tills du slår på dem. Själva biblioteket finns kvar i Sidekicks databas: mappen är en kopia som när som helst kan skrivas på nytt.

## Det här hamnar i valvet

Sidekick skriver bara i mappen `Sidekick` i valvet.

| Sökväg | Vad det är |
| --- | --- |
| `Sidekick/Index.md` | Allt i biblioteket, med det du vill läsa härnäst överst. |
| `Sidekick/Guide.md` | Hur mappen fungerar, med dina egna regler för hur sidor skrivs. |
| `Sidekick/Sources/` | En fil per sparad källa. |
| `Sidekick/Wiki/` | Sidorna som Claude skriver utifrån källorna. |
| `Sidekick/Inbox/` | Här lägger du nya klipp. Ett sparat klipp flyttas till `Inbox/Imported/`. |

Varje källa har egenskaper som du kan filtrera på i Obsidian, till exempel i en Bases-vy: `title`, `source_url`, `saved`, `reading_state` (`added`, `skimmed` eller `read`), `read_next` och `topics`.

## Slå på

1. Välj valvet. Mappen måste finnas på servern, tillhöra din egen användare och inte vara skrivbar för alla. Ange valvets egen mapp, aldrig din hemmapp: Docker monterar den mapp du anger, och arbetaren kan inte se att det är din hemmapp eller att sökvägen gick genom en symbolisk länk.
2. Sätt de två raderna i `selfhost.env`. Användaren och gruppen är det som `id -u` och `id -g` skriver ut för den användare som äger valvet. Använd aldrig `0` (root): då vägrar speglingen att köra, och hela arbetaren skulle köras som root.

   ```bash
   SELFHOST_LIBRARY_VAULT_DIR=/home/you/Obsidian/Vault
   SELFHOST_LIBRARY_VAULT_USER=1000:1000
   ```

3. Starta arbetaren igen:

   ```bash
   docker compose --env-file selfhost.env up -d automation-worker
   ```

4. Biblioteket är ett rum som är av tills du nämner det: lägg till `library` i `SIDEKICK_ENABLED_ROOMS` i `selfhost.env` (till exempel `work,start,journal,shopping,contacts,library,control`) och starta om Sidekick. Slå sedan på biblioteket och dess mapp i bibliotekets inställningar i Sidekick.

Filerna dyker upp ungefär en minut efter den senaste ändringen i biblioteket. Händer ingenting hittar du orsaken i arbetarens logg:

```bash
docker compose --env-file selfhost.env logs automation-worker
```

En rad med `library vault not used` innehåller något av de här orden:

| Ord | Vad du gör |
| --- | --- |
| `runs_as_root` | Arbetaren körs som root. Sätt `SELFHOST_LIBRARY_VAULT_USER` till din egen användare, inte `0`. |
| `missing` | Mappen finns inte. Skapa den som din egen användare. |
| `not_owned` | Mappen tillhör en annan användare än den i `SELFHOST_LIBRARY_VAULT_USER`. Docker skapar en saknad mapp som `root`: ta bort den tomma mappen och skapa den själv. |
| `world_writable` | Alla får skriva i mappen. Kör `chmod o-w` på den. |
| `not_absolute` | Sökvägen är inte absolut, eller har `..` i sig. Ange hela sökvägen, till exempel `/home/du/Obsidian/Vault`. |
| `not_a_directory` | Sökvägen, eller något i den, är en fil och inte en mapp. |
| `root_directory` | Sökvägen är `/`, diskens rot, eller ingenting alls. Ange valvets egen mapp. |
| `home_directory` | Sökvägen är din hemmapp. Ange valvets egen mapp inuti den. |
| `bad_record` | En post i databasen har ett namn som inte kan vara ett filnamn, vilket bara en handredigerad databas kan ha. Öppna ett ärende; resten av mappen skrivs inte förrän det är rättat. |
| `symlink` | Något i `Sidekick`, `Sources` eller `Wiki`, eller utan Docker en del av sökvägen, är en symbolisk länk. Ta bort den eller ange den riktiga sökvägen. |
| `io_error` | Disken är full, eller så får arbetaren inte läsa eller skriva i mappen. |
| `several_owners` | Två personer på samma server har slagit på mappen. Den kan bara tillhöra en. |

Utan Docker sätter du `SIDEKICK_LIBRARY_VAULT_DIR` till valvets absoluta sökväg och kör automationsarbetaren som din egen användare, inte som root. Då nekar Sidekick också din hemmapp (`home_directory`) och en sökväg med en symbolisk länk i (`symlink`).

## Spara webbsidor med Obsidian Web Clipper

1. Installera [Obsidian Web Clipper](https://obsidian.md/clipper) i webbläsaren.
2. Öppna inställningarna, välj din mall och sätt anteckningens plats till `Sidekick/Inbox`. Behåll egenskaperna `title` och `source`: Sidekick läser de två och struntar i resten.
3. Klipp en sida. Sidekick tar filen när den har satt sig: den har inte ändrats på en minut, och dess storlek och tider är desamma vid två varv i rad (arbetaren tittar var 30:e sekund). Sedan sparas sidan som en obearbetad källa och filen flyttas till `Sidekick/Inbox/Imported`. En fil som fortfarande växer får vänta. Kan ditt synkverktyg pausa mer än en minut mitt i en fil: låt det skriva till ett namn som inte slutar på `.md` och döpa om filen när den är hel, för en fil som flyttas medan verktyget håller den öppen får resten av sin text bara i `Imported`.
4. Be Claude bearbeta biblioteket när du vill att källan ska rensas, sammanfattas och kopplas till ämnen.

Samma klipp sparas en gång, hur många gånger det än hamnar i inkorgen. Sidekick öppnar aldrig adressen själv, och inget klipp raderas.

En fil som inte går att spara ligger kvar i inkorgen, och loggen räknar varför: `not_regular` och `hard_link` (länkar följs inte), `too_large` (över 1 MiB), `text_too_long` (över 200 000 tecken), `not_utf8`, `empty`, `unreadable` eller `rejected`. `too_many_files` betyder att inkorgen har fler än 5 000 filer och mappar, och att Sidekick inte tittade på resten: flytta ut några av dem. Högst 200 källor sparas på ett dygn, vare sig de kommer från inkorgen, appen, telefonen eller Claude; resten av klippen väntar.

## Om du ändrar en fil

Sidekick skriver aldrig över en fil som du har ändrat, och tar aldrig bort den, inte ens om du bara har ändrat en egenskap. Filen slutar då att uppdateras. Vill du ha Sidekicks version igen raderar du filen: den skrivs på nytt inom en kvart. Vill du ta bort en källa lägger du den i papperskorgen i Sidekick, så försvinner den orörda filen.

Dina egna anteckningar är trygga var som helst i valvet, och du kan länka till bibliotekets filer: en fil behåller det namn den först skrevs med, också när du döper om sidan eller källan i Sidekick (titeln i filen ändras, filnamnet inte). Bara en fil som du raderar, och vars post sedan tas bort och återställs, kan få ett nytt namn. Det du ändrar i Obsidian läses inte tillbaka till Sidekick.

## Synka till telefonen

Sidekick synkar ingenting. [Syncthing](https://syncthing.net/) fungerar bra, eftersom det går mellan dina egna enheter:

1. Kör Syncthing på servern som samma användare som äger valvet, och dela valvet med datorn och telefonen. På Android använder du appen Syncthing-Fork.
2. Klipp på datorn. Filen färdas till inkorgen på servern, och Sidekicks filer färdas tillbaka.
3. Öppna den synkade mappen som ett valv i Obsidian på telefonen.

Använder du Obsidian Sync i stället måste valvet vara öppet i Obsidian på den maskin som har mappen.

## Håll skript avstängda

Källorna är text från webben. Sidekick tar bort skript, bilder, inbäddningar och frågor innan en fil skrivs, men ett tillägg som kör kod från anteckningar är ändå en risk i alla valv med andras text. Filerna i `Inbox` och `Inbox/Imported` är dina klipp som de var, inte rensade.

- Håll **Enable JavaScript queries** och **Enable inline JavaScript queries** avstängda i Dataview.
- Håll **Trigger Templater on new file creation** avstängt i Templater.
- Låt inte andra tillägg köra kod från mappen `Sidekick`.

## Backup och avstängning

Mappen ingår inte i Sidekicks backup, eftersom den kan skrivas på nytt från databasen. Efter en återställning känner Sidekick igen sina egna filer och fortsätter där den var. Dina egna anteckningar och ändrade filer säkerhetskopierar du som resten av valvet.

Vill du stänga av tar du bort de två raderna ur `selfhost.env` och startar arbetaren igen. Filerna ligger kvar. En kopia av servern som har återställts med `--neutral` skriver aldrig i valvet.
