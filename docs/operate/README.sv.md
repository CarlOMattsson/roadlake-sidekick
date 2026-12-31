# Drift

[English](README.md)

<!-- description: En karta över det du gör som driftar en Sidekick-server – ansluta Claude, uppdatera, ta backup, slå på minnet och para ihop Android. -->

Här finns guiderna för dig som sköter en Sidekick-server. Varje guide gör en sak. Har du inte startat servern än börjar du i [Första starten på en server](../start/self-hosted-server.sv.md).

Sidekick körs dagligen på Linux; macOS är ännu inte provat. Ta en backup innan du ändrar något.

## Ansluta

- [Anslut Claude](connect-claude.sv.md): registrera inloggningen, lägg till connectorn och bestäm vad sessionen får göra.
- [Bygg, installera och para ihop Android](pair-android.sv.md): ladda ner den signerade appen eller bygg den ur källkoden, och koppla telefonen med en engångskod.
- [Para ihop en klocka](pair-watch.sv.md): öppna parkoppling i tio minuter, jämför koden på klockan och godkänn den på servern.
- [Påminnelser via ntfy](push-reminders.sv.md): slå på påminnelser till telefonen, via den publika ntfy-servern eller en egen.
- [Webhooks för Home Assistant och Tasker](webhooks.sv.md): låt hem- eller telefonautomation lägga till en vara eller en uppgift, med en token per integration.
- [Webbytan i din egen webbläsare](web-workspace.sv.md): slå på den valfria webbytan, logga in en webbläsare med en engångskod och återkalla den.
- [Kör AI-steg](ai-steps.sv.md): godkänn en plan, låt din egen Claude Code eller din egen server köra AI-stegen och granska det den skriver.
- [En daglig rutin med automationer](daily-routine.sv.md): låt Claude skriva en automation, godkänn den i appen, kör den varje dag och ta ställning till förslagen.

## Sköta

- [Uppdatera](update.sv.md): hämta ny kod och kör migreringarna, från källkod eller till en signerad avbild.
- [Backup och återställning](backup-and-restore.sv.md): ta krypterade backuper, förvara nyckeln på annat håll och läs tillbaka.
- [Ha en kopia av backuperna utanför servern](offsite-backup.sv.md): skicka de krypterade backuperna till Google Drive, S3, Backblaze B2 eller en NAS, kontrollera att de är färska och återställ från dem.
- [Få veta när servern ligger nere](watchdog.sv.md): en vakt för den publika adressen, databasen, workrarna och backuperna, och ett dödmansgrepp för när maskinen är borta.
- [Resursgränser och hemligheter per container](limits-and-secrets.sv.md): ändra minnes- och processgränserna och se vilka inställningar varje container får.
- [Töm papperskorgen](empty-trash.sv.md): radera för gott det som ligger i papperskorgen, med ett kommando.
- [Flytta data mellan installationer](move-data.sv.md): ta med dina poster till en ny server eller en tom databas.

## Lägga till

- [Slå på minnet](memory.sv.md): starta Hindsight och välj vilken modellleverantör som får texten.
- [Öppna biblioteket i Obsidian](library-vault.sv.md): spegla ditt läsbibliotek till ett valv och spara webbsidor med Obsidian Web Clipper.
- [Ange en licensnyckel](license-key.sv.md): spara en nyckel i ett rum, i Android-appen eller från kommandoraden.

## Jobbdatorn

Jobbpaketet har egna guider, eftersom det körs lokalt mot Claude Desktop och har ett stängt nätverk.

- [Drift av jobbpaketet](work-laptop/README.sv.md): nätverket, start vid inloggning, backup och uppdatering, modellservern och avinstallation.

## Slå upp

- [Compose-profiler och filer](../reference/selfhost-profiles.sv.md)
- [Säkerhet och integritet i klartext](../explanation/security-and-privacy.sv.md)
