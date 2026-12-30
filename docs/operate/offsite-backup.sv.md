# Ha en kopia av backuperna utanför servern

[English](offsite-backup.md)

<!-- description: Skicka krypterade backuper utanför servern, till exempel till Google Drive, S3 eller en NAS, kontrollera att kopian är färsk och återställ från den. -->

Skicka dina krypterade backuper till en plats utanför servern, till exempel Google Drive, S3, Backblaze B2 eller en NAS, kontrollera att den senaste kopian är färsk och återställ från den.

De [krypterade backuperna](backup-and-restore.sv.md) ligger på samma maskin som databasen. Går disken eller maskinen förlorad försvinner de med den. Den här guiden lägger till en valfri andra kopia på ett annat ställe. Den är avstängd tills du sätter en enda inställning.

## Vad den gör

- **Bara krypterade filer lämnar maskinen.** `offsite.py` skickar en fil bara när namnet är ett av Sidekicks färdiga backupnamn *och* innehållet är den krypterade formen (en ägarbackup, en databasögonblicksbild eller en krypterad fotofil). En okrypterad fil med ett sådant namn avvisas och inget av den skickas. Alla andra filer i mappen ignoreras.
- **Vilken plats som helst som rclone når, eller en mapp.** Målet är antingen `rclone:<remote>:<mapp>` eller `dir:<absolut sökväg>`. En rclone-remote täcker Google Drive, S3-kompatibel lagring, Backblaze B2, OneDrive, SFTP, WebDAV och fler, och ingen leverantör har kod i Sidekick. Ett `dir:`-mål är en NAS eller ett USB-minne som är monterat.
- **Du äger inloggningsuppgifterna.** Du skapar rclone-remoten själv med `rclone config`. Sidekick läser, sparar eller loggar aldrig uppgifterna. Loggraderna innehåller måltyp, filnamn, storlek och utfall, inget mer.
- **Varje uppladdning kontrolleras.** Efter uppladdningen jämförs kopian med den lokala filen på storlek och, där fjärrsidan har en, på kontrollsumma (Google Drive har det). En kopia som inte stämmer raderas igen och rapporteras.
- **Gallring på målet.** Som standard sparas den senaste kopian för var och en av de senaste 7 dagarna, 4 veckorna och 6 månaderna, per sorts fil. Den nyaste kopian sparas alltid. Bara filer med Sidekicks egna backupnamn gallras någonsin; allt annat du har i mappen lämnas ifred, och det gör fotofilerna också.
- **En färskhetskontroll** säger till när den nyaste kopian på målet är äldre än en gräns (36 timmar som standard) och avslutar med en felkod, så att du eller en vakt märker det.

Backuptjänsten har medvetet ingen väg ut på internet, så uppladdningen är ett litet skript som körs på värden efter backupen, inte inne i containern.

## Inställningar

De står i `offsite.env` bredvid `offsite.sh` (kopiera `offsite.env.example`), eller i miljön. De står inte i `selfhost.env`: API:et läser hela den filen och vägrar ett `SIDEKICK_`-namn det inte känner till. Filen innehåller ingen hemlighet.

| Inställning | Standard | Vad den gör |
| --- | --- | --- |
| `SIDEKICK_OFFSITE_TARGET` | tom (av) | `rclone:<remote>:<mapp>` eller `dir:<absolut sökväg>`. En egen mapp under remoten krävs. |
| `SIDEKICK_OFFSITE_KEEP_DAILY` | 7 | Antal dagar som en kopia sparas för (minst 1). |
| `SIDEKICK_OFFSITE_KEEP_WEEKLY` | 4 | Antal ISO-veckor som en kopia sparas för (0 stänger av). |
| `SIDEKICK_OFFSITE_KEEP_MONTHLY` | 6 | Antal månader som en kopia sparas för (0 stänger av). |
| `SIDEKICK_OFFSITE_MAX_AGE_HOURS` | 36 | Åldern då `offsite.sh status` kallar den nyaste kopian för gammal. |
| `SIDEKICK_OFFSITE_RCLONE` | `rclone` | rclone-programmet, om det inte finns i `PATH`. |

## Exempel: Google Drive

Du behöver `backup`-profilen igång (se [Backup och återställning](backup-and-restore.sv.md)), `python3` och `docker compose` på värden samt ett Google-konto. Stegen kör du själv, för hand, på servern.

1. **Installera rclone.** Det officiella skriptet är `sudo -v ; curl https://rclone.org/install.sh | sudo bash`. Distributionernas paket är ofta gamla. Kontrollera med `rclone version`.
2. **Gör ett eget klient-ID** (rekommenderas). rclones delade Google-klient-ID har en gemensam hastighetsgräns och är på väg att dras tillbaka, så skapa ett eget i Google Cloud-konsolen enligt [rclones Drive-guide](https://rclone.org/drive/#making-your-own-client-id). Spara klient-ID och hemlighet till nästa steg.
3. **Skapa Drive-remoten.** Kör `rclone config`, svara `n` (ny remote), döp den till `gdrive`, välj lagringstypen `drive` och ange ditt klient-ID och din hemlighet. Som scope väljer du `drive.file`: rclone ser då bara filer som den själv har skapat, och det är allt backuperna behöver. Svara `n` på auto config på en server utan webbläsare och följ anvisningen (kör `rclone authorize "drive"` på en dator med webbläsare och klistra in svaret). Svara `n` på "Shared Drive" för din egen My Drive.
4. **Valfritt, försvar på djupet: en crypt-remote ovanpå.** Backuperna är redan krypterade med din backupnyckel, så det här är ett andra lager som också döljer filnamnen. Kör `rclone config` igen, `n`, döp den till `gdrive-crypt`, lagringstyp `crypt`, remote `gdrive:sidekick-backups`, filnamnskryptering `standard`, och låt rclone skapa lösenordet och saltet. **Förvara båda lösenorden och `rclone config file` någon annanstans än på den här servern**: utan dem går crypt-kopian inte att läsa. En crypt-remote har ingen kontrollsumma, så varje uppladdning verifieras då bara på storlek (backupen är ändå autentiserad av sin egen kryptering).
5. **Sätt målet** i `offsite.env`:
   ```bash
   cp offsite.env.example offsite.env
   chmod 600 offsite.env
   # med crypt-remoten:
   #   SIDEKICK_OFFSITE_TARGET=rclone:gdrive-crypt:sidekick-backups
   # utan den:
   #   SIDEKICK_OFFSITE_TARGET=rclone:gdrive:sidekick-backups
   ```
6. **Kör en backup och skicka den.** Se till att en backup finns (`docker compose --env-file selfhost.env --profile backup up -d` skriver en vid start) och kör sedan:
   ```bash
   ./offsite.sh
   ```
   Du ska se rader som `offsite: uploaded target=rclone file=sidekick-backup-….skbackup size=… verified=checksum`. Körs det igen skickas inget som redan finns.
7. **Titta själv.** `rclone ls gdrive-crypt:sidekick-backups` (eller `gdrive:sidekick-backups`) listar filerna. Med en crypt-remote visar samma mapp på Drives webbsida bara förvrängda namn.
8. **Schemalägg det** efter backupen, som som standard körs var 24:e timme. En cron-rad på värden:
   ```cron
   17 */6 * * *  cd /path/to/roadlake-sidekick/deploy/selfhost && ./offsite.sh >> offsite.log 2>&1
   ```
   Skriptet går att köra om, så en körning som uteblev tas igen vid nästa.

## Kontrollera att den är färsk

```bash
./offsite.sh status      # exit 0 färsk, 1 gammal eller ingen, 3 målet går inte att läsa
```

Den skriver en rad (`fresh` eller `stale`, med åldern) och felkoden är till för en vakt eller för cron-mejl. Utan satt mål skriver den `off` och avslutar med 0. [Vakten](watchdog.sv.md) frågar åt dig och skickar ett meddelande.

## Återställ från kopian utanför servern

Lista vad som finns och ge filnamnet till `restore.sh`. Det hämtar backupen och dess fotofiler till en privat tillfällig mapp, återställer från den som vanligt (plan först, `--apply` för att skriva) och tar bort mappen igen:

```bash
./offsite.sh list
./restore.sh --from-offsite sidekick-backup-20261206T030000Z-0123456789ab.skbackup --target-owner UUID
./restore.sh --from-offsite sidekick-backup-20261206T030000Z-0123456789ab.skbackup --target-owner UUID --apply
```

Du behöver backupnyckeln som alltid: kopian är krypterad med den, och nyckeln får inte bara finnas på den server du förlorade. Vill du hämta en fil utan att återställa den, använd `python3 -I offsite.py fetch NAMN --dest MAPP [--media]`. Återställ från en kopia utanför servern minst en gång innan du behöver den.

## Exempel: S3 eller Backblaze B2

Alla S3-kompatibla tjänster fungerar på samma sätt. Skapa en hink och en applikationsnyckel som bara får skriva dit, och kör sedan:

```bash
rclone config        # n, namn: b2, lagring: b2 (eller s3 och din leverantör), konto/nyckel-ID och applikationsnyckel
rclone lsd b2:       # visar dina hinkar
```

och i `offsite.env`:

```bash
SIDEKICK_OFFSITE_TARGET=rclone:b2:my-bucket/sidekick-backups
```

Allt annat är likadant. För S3 anger du remotens `provider` och `endpoint` i `rclone config`. Objektlagring ger en kontrollsumma, så varje uppladdning verifieras på storlek och kontrollsumma.

## En mapp eller en NAS

```bash
SIDEKICK_OFFSITE_TARGET=dir:/mnt/nas/sidekick-backups
```

Katalogen måste redan vara monterad. Filerna skrivs under ett tillfälligt namn och döps om, så en halvskriven fil har aldrig ett färdigt namn.

## Vad som kopieras och inte

- Kopieras: ägarbackuperna (`.skbackup`), journalens fotofiler (`media/`, redan krypterade) och de krypterade databasögonblicksbilderna från `update.sh` (`update-state/snapshots/`).
- Kopieras: filerna `sidekick-health-guard-*.sealed`, de krypterade förteckningarna över raderad hälsodata bredvid backuperna, en för varje instans som skriver till mappen. De skickas på nytt vid varje körning, gallras aldrig och hämtas alla tillsammans med en backup av `--from-offsite`. Se [Backup och återställning](backup-and-restore.sv.md).
- Hälsodata som du har raderat finns kvar i kopior som gjorts tidigare, även på målet, tills gallringen där tar bort dem (med förvalen i upp till ungefär sex månader).
- Kopieras inte: Hindsight-minnets volym (se [Backup och återställning](backup-and-restore.sv.md)), `selfhost.env` och din backupnyckel. Förvara nyckeln på ett säkert ställe för sig.
- Fotofilerna läggs bara till och gallras aldrig på målet, eftersom en sparad backup fortfarande kan lista dem. Mappen kan därför växa med tiden.

## En annan sorts mål

Uppladdningen, gallringen och färskhetskontrollen är desamma för varje mål. Ett mål är en liten klass med fem operationer i `deploy/selfhost/offsite.py`: `upload`, `list`, `prune`, `fetch` och `verify`. `RcloneTarget` och `LocalDirTarget` är de två som finns; ett till, till exempel restic, är en klass till och en rad till i `make_target`.
