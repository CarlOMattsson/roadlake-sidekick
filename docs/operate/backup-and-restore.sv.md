# Backup och återställning

[English](backup-and-restore.md)

<!-- description: Ta krypterade backuper av dina data och läs tillbaka dem. Förvara nyckeln och en kopia av backuperna någon annanstans än på servern. -->

Ta krypterade backuper av dina data och läs tillbaka dem. Förvara nyckeln och en kopia av backuperna någon annanstans än på servern.

Det här innehåller varje kopia:

| Kopia | Skapas av | Innehåller | Återställs med |
| --- | --- | --- | --- |
| Krypterad ägarbackup (`.skbackup`) | `--profile backup` och `update.sh --apply` | en eller flera ägares data, som en export | `restore.sh` (`sidekick-backup import`) |
| Dagbokens fotofiler | `--profile backup` | fotona som filer, var och en krypterad för sig, i `media/` bredvid backupfilerna | `restore.sh`, med den `media/`-mappen |
| Krypterad ögonblicksbild av databasen | `update.sh --apply`, i `update-state/snapshots/` | hela databasen | stegen nedan |
| Hindsight-minnet | inget automatiskt | volymen `hindsight_pg0` | stegen nedan |

**Ägarbackuper.** Skapa nyckeln och lägg den i `selfhost.env` som `SIDEKICK_BACKUP_ENCRYPTION_KEY`, och starta
sedan profilen. Spara en kopia av nyckeln någon annanstans än på den här maskinen: utan den går varken
backuperna eller uppdateringarnas ögonblicksbilder att läsa.

```bash
docker compose --env-file selfhost.env run --rm --no-deps api sidekick-backup keygen
docker compose --env-file selfhost.env --profile backup up -d
```

Filerna hamnar i `/var/lib/sidekick/backups` i volymen `state` och sparas så länge som `selfhost.env` anger.
Kopiera dem från maskinen:

```bash
mkdir -p backups && docker compose --env-file selfhost.env --profile backup cp backup:/var/lib/sidekick/backups/. ./backups/
```

Vill du skicka kopian från maskinen automatiskt, till Google Drive, S3, Backblaze B2 eller en NAS, med gallring och en färskhetskontroll, se [Ha en kopia av backuperna utanför servern](offsite-backup.sv.md).

**Dagbokens foton.** Filen `.skbackup` innehåller fotona som rader (plats, kamera, text), inte själva filerna. Filerna
ligger i volymen `media`, som `api` och arbetarna monterar och som backuptjänsten monterar skrivskyddad. Varje backup
kopierar dem, en krypterad fil per foto, till `media/` bredvid backupfilerna (`/var/lib/sidekick/backups/media`). Bara
filer som mappen inte redan har kopieras, så en backup efter den första går snabbt, och en fil lämnar mappen när ingen
sparad backup längre listar den. Namnen är en nyckelad hash av ägaren och fotot, så mappen avslöjar inte vilket foto som
är vilket. Kopieringskommandot ovan tar med `media/`-mappen: förvara den tillsammans med backupfilerna. En
uppdateringsbild är en databasdump och innehåller inte fotofilerna. Ingen av dem innehåller dagens tempo på Start: efter
en återställning är dagen "som vanligt". En fil som redan var förlorad när backupen togs
stoppar den inte: backupen noterar det och arbetaren loggar hur många som saknas. För att se vad som är förlorat kan du
hasha varje fil som databasen nämner (bara antal; slutstatus 1 om någon saknas eller är skadad) och läsa varje fil som en
backup listar:

```bash
docker compose --env-file selfhost.env run --rm --no-deps api sidekick-admin media verify
docker compose --env-file selfhost.env --profile backup exec backup sidekick-backup verify \
  /var/lib/sidekick/backups/<fil>.skbackup --media-directory /var/lib/sidekick/backups/media
```

**Ledigt utrymme och gallring.** En ny ägarbackup, och ögonblicksbilden i `update.sh --apply`, skrivs bara när
katalogen har plats: minst den senaste färdiga filens storlek gånger `SIDEKICK_BACKUP_SPACE_MARGIN_PCT` (förval 150,
minst 100) och minst 64 MiB. För ögonblicksbilden läser `update.sh` golvet från sin egen miljö som
`SIDEKICK_BACKUP_SPACE_FLOOR_MB` (förval 64). Den första har inget att jämföra med, så då gäller
bara golvet. Annars vägrar kommandot med ett tydligt fel; `update.sh` kontrollerar detta **innan** något stoppas
(journal `ABORTED`, inget rört), och ett ledigt utrymme som inte går att läsa räknas som en vägran. Ägarbackuperna
behåller minst de `SIDEKICK_BACKUP_MIN_KEEP` (förval 5) senaste färdiga filerna, hur gamla de än är, utöver antals- och
åldersgränserna. `update.sh` gallrar ögonblicksbilder först efter en **lyckad** uppdatering, behåller de
`SIDEKICK_SNAPSHOT_KEEP` (förval 5, läses ur skriptets egen miljö) senaste och aldrig den som nyss togs. Gallringen rör
bara filer vars hela namn har den färdiga formen (`sidekick-pre-<UTC-tid>.dump.enc`,
`sidekick-backup-<UTC-tid>-<id>.skbackup`), aldrig en `.partial`, en dold fil, en symbolisk länk eller något annat du
lagt där.

**Gallrad text ligger kvar i äldre dumpar.** När Sidekick raderar text, för att lagringstiden har gått ut eller för att
du har raderat den, finns den kvar i databasdumpar som gjorts tidigare. En uppdateringsbild har ingen tidsgräns: den
ligger kvar tills `SIDEKICK_SNAPSHOT_KEEP` (förval 5) nyare bilder har tagits av lyckade uppdateringar, så med få
uppdateringar kan det bli månader eller år. Vill du få bort texten tidigare raderar du bildfilerna själv. Ägarbackuper
som gjorts tidigare kan också innehålla den, tills gränserna ovan gallrar dem.

**Storlekstak.** En ägarbackup rymmer högst 512 MiB klartext: en större nekas när den skapas (en säker loggrad,
ingenting skrivs), och `sidekick-backup import` nekar en större backup eller export innan den läses. En backup över
512 MiB klartext som skrevs innan taket fanns går inte att importera, och det finns avsiktligt ingen inställning för
att höja taket. Taket tillämpas medan exporten läses, så en för stor backup nekas efter ungefär så mycket data och inte först när hela
databasen har lästs in. Krypteringen är inte strömmande (backupen är en enda Fernet-token), så en backup strax under
taket hålls fortfarande i minnet, och i några kopior, medan den krypteras och läses tillbaka.

**Återställ en ägare** från en `.skbackup`-fil (eller en okrypterad ägarexport, `.json`) till en befintlig, tom ägare
(skapa den först med `sidekick-admin create-user`, steg 3 under [Första start](../start/self-hosted-server.sv.md#första-start)). `restore.sh` är ett tunt
omslag kring `sidekick-backup import` i en engångscontainer av `api`. Det visar planen och skriver ingenting utan
`--apply`; med `--apply` skriver det exakt den plan det just visade (matchad med checksumman) och kontrollerar
radantalen. En målägare som redan har data nekas, och det gör också fel nyckel eller en ändrad plan. Backuper och exporter från alla releaser läses (exportformat 4 och senare, upp till det nuvarande); äldre format från före releaserna läses inte. Utan omslaget används `sidekick-backup import`:

```bash
./restore.sh --backup FILE.skbackup --target-owner UUID [--source-owner UUID]           # bara planen
./restore.sh --backup FILE.skbackup --target-owner UUID [--source-owner UUID] --apply
```

**Teståterställning: en neutral kopia.** En kopia som återställts från en backup har originalets pushprenumerationer,
webhook-tokens och nycklar. Startas den som den är kan den skicka påminnelser till ägarens telefon, köra server-AI på
ägarens modellkonto, skriva till ägarens minnesbank och skriva över backuper. Lägg till `--neutral` på
`restore.sh --apply` (det skriver `SIDEKICK_NEUTRAL_COPY=true` i `selfhost.env` innan något annat skrivs) eller sätt
raden själv innan du startar en kopia:

```bash
./restore.sh --backup FILE.skbackup --target-owner UUID --apply --neutral
```

Med `SIDEKICK_NEUTRAL_COPY=true` tvingar varje Sidekick-process av följande, vad deras egna variabler än säger, och
ingen annan inställning kan slå på något av det igen: pushutskick (`SIDEKICK_PUSH_ENABLED`), server-AI och dess
kontroll (`SIDEKICK_AI_RUNNER_ENABLED`, `SIDEKICK_AI_CHECK_PROVIDER`), webhook-ingången (`SIDEKICK_WEBHOOKS_ENABLED`),
härlett minne inklusive utskick och bankstädning (`SIDEKICK_MEMORY_ENABLED`, `SIDEKICK_MEMORY_INGEST_ENABLED`,
`SIDEKICK_MEMORY_ORPHAN_SWEEP_ENABLED`), bibliotekets mapp (`SIDEKICK_LIBRARY_VAULT_DIR`) och schemalagda backuper
(`SIDEKICK_BACKUP_ENABLED`). Att läsa kopian fungerar som vanligt: MCP-servern, companion-adaptern och API:et är på, och det är också uppgifter som återkommer inne i kopian.
Varje process loggar `NEUTRAL COPY` en gång vid start. Starta om stacken för att raden ska gälla; vill du göra kopian till
en skarp instans tar du bort raden och startar om. Sätt den aldrig på den skarpa instansen, och peka inte en telefon mot
en kopia som ska vara tyst.

Fotona följer med ägaren. `restore.sh` tar `media/`-mappen som ligger bredvid backupfilen, eller den du anger med
`--media-dir MAPP`, och skriver filerna till volymen `media` under målägaren. Planen visar hur många filer den listar
och hur många den kan läsa; utan mappen säger planen att inga kan läsas och `--apply` avvisar innan något skrivs. En
exportmapp (exportdokumentet och en mapp `media/`) återställs på samma sätt, som `--backup MAPP`. Gör en från en
backup med `sidekick-backup extract-export-folder FIL.skbackup UTMAPP` (mappen får inte finnas ännu; fotofilerna
dekrypteras in i den, så håll den privat) och kontrollera en med `sidekick-owner-export verify MAPP`.

För en backup från en tidigare installation måste nyckeln vara den som den installationen krypterade den med, inte den nya nyckeln från `keygen` ovan, som inte kan dekryptera den. Nyckeln läses från `SIDEKICK_BACKUP_ENCRYPTION_KEY` i `selfhost.env` (eller från `--key-file` nedan); en okrypterad `.json`-export behöver ingen nyckel, om inte filer `sidekick-health-guard*.sealed` ligger bredvid den (se nedan), för de läses med nyckeln. Utan omslaget kör du kommandot själv och tillämpar i ett andra steg med den checksumma planen skrev ut
(`FILE` som `-` läser standard in; `--key-file PATH` läser nyckeln från en fil med läge 600 i stället för från
miljön):

```bash
sidekick-backup import FILE --target-owner UUID [--source-owner UUID]
sidekick-backup import FILE --target-owner UUID [--source-owner UUID] --apply --plan-checksum SHA256
```

**Återställ hela databasen** från en ögonblicksbild som en uppdatering tog (till exempel efter en dålig
migrering). Ögonblicksbilden är en `pg_dump -Fc`-fil där ägarna ingår, så ingen reparation behövs efteråt.
Den gamla databasen byter namn och raderas inte:

```bash
(umask 077; ./update.sh --decrypt-snapshot update-state/snapshots/<file>.dump.enc > snapshot.dump)
# Ögonblicksbilden är från före uppdateringen, så starta imagen som kördes då, inte den nya i release.env.
# update.sh skriver den i journalen när uppdateringen startar; release.env är inte tillförlitlig här, för efter en
# misslyckad migrering har den inte skrivits om än och kan peka på imagen före den föregående.
PREV="$(grep ' STARTED ' update-state/journal.log | tail -n 1 | sed -n 's/.* previous=\([^ ]*\).*/\1/p')"
export SIDEKICK_API_IMAGE="${PREV:-roadlake-sidekick:selfhost}"
C="docker compose --env-file selfhost.env"        # ingen release.env här
$C --profile backup --profile push --profile memory --profile ai --profile web stop api automation-worker backup push memory-worker ai-worker web
PG="$C exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -q"
$PG -d postgres -c "ALTER DATABASE sidekick RENAME TO sidekick_before_restore"
$PG -d postgres <<'SQL'
CREATE DATABASE sidekick;
GRANT CONNECT ON DATABASE sidekick TO sidekick_migrator, sidekick_app;
GRANT CREATE ON DATABASE sidekick TO sidekick_owner;
SQL
$PG -d sidekick -c "GRANT CREATE, USAGE ON SCHEMA public TO sidekick_migrator"
$C exec -T postgres pg_restore -U postgres -d sidekick --exit-on-error --single-transaction < snapshot.dump
$C --profile vps up -d                                            # med de profiler du använder
```

När den återställda installationen svarar: låt filerna stämma med den. `release.env` går tillbaka till den
föregående imagen (filen tas bort om det var ett lokalt bygge), och journalen antecknar återställningen så att
nästa uppdatering tillåts:

```bash
case "$PREV" in *@sha256:*) printf 'SIDEKICK_API_IMAGE=%s\n' "$PREV" > release.env ;; *) rm -f release.env ;; esac
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) ROLLED_BACK manual-restore" >> update-state/journal.log
```

Om ett steg misslyckas: släpp den nya databasen och ge `sidekick_before_restore` tillbaka sitt namn. När den
återställda installationen fungerar frigör `$PG -d postgres -c "DROP DATABASE sidekick_before_restore"`
utrymmet. Den dekrypterade `snapshot.dump` innehåller all din data i klartext. Den skrevs så att bara du kan
läsa den, så radera den (eller lägg den på krypterad lagring) när du är klar. Återställningskommandona har
körts mot en tillfällig PostgreSQL som sattes upp med `postgres-init.sh`; resultatet hade samma ägare och
rättigheter som originalet. En ögonblicksbild är en dump av ett enda ögonblick: volymen `state` (lagringen av
OAuth-klienter) ingår inte, och inloggade klienter kan behöva logga in igen.

**Hälsodata.** Krypterade ägarbackuper och krypterade ögonblicksbilder av databasen innehåller hälsodatan och dess
samtycken, och det gör även ägarexporten. `sidekick-backup extract-export` och `extract-export-folder` tar
`--without-health` för en fil du tänker visa någon. En dump du gör själv innehåller hälsodatan i klartext om du inte
krypterar den.

Bredvid backupfilerna ligger `sidekick-health-guard-<id>.sealed`, en kopia av förteckningen över raderad hälsodata,
krypterad med backupnyckeln. Den innehåller inget hälsovärde. Id:t är instansens eget: varje instans lägger till i sin
egen fil och skriver aldrig någon annans. En kopia stoppar aldrig en backup. En som nyckeln inte kan läsa (nyckeln har
bytts eller filen är skadad) döps om till `...-unreadable-....sealed` och sparas, en ny skrivs, och det syns i workerns
logg och i utskriften från `sidekick-backup create` (`health_copies_unreadable`, eller `health_copy_failed` när ingen
kopia kunde skrivas). Förvara kopiorna med backuperna: `restore.sh` tar alla som ligger bredvid `--backup`-filen, och
`sidekick-backup import -` behöver `--guard-copy` med en fil eller en mapp. En import tillämpar varje kopia den kan läsa
och namnger dem den inte kan läsa i en varning och i `unreadable_health_copies`; det som bara en sådan kopia förtecknar
som raderat tillämpas inte, och återställd hälsodata hålls tills du har svarat. En fil som anges med `--guard-copy` måste
gå att läsa. En ensam `sidekick-health-guard.sealed` från en tidigare version läses fortfarande. Samma förteckning finns utanför databasen i `SIDEKICK_STATE_DIRECTORY`
(i volymen `state` med den medföljande Compose-filen). Bara API:et skriver den. En lokal MCP-server eller en worker som
ser en annan katalog, eller en databas som API:et ännu inte har fört ikapp, nekar hälsodata och ändrar ingenting. En
relativ `SIDEKICK_STATE_DIRECTORY` läses från arbetskatalogen, eller vid `--env-file` från den filens mapp.

En återställning tar inte tillbaka rader som är äldre än 365 dagar eller som förteckningen säger är raderade. Hälsodata
som har importerats med `restore.sh` är därefter **spärrad**: ingen kan läsa den, inte heller Claude, och ingen
uppladdning tas emot, förrän du svarar behåll eller radera från en parkopplad telefon (Android-appen har ingen skärm för
det ännu). Detsamma händer när Sidekick startar med hälsodata men utan den vaktfil som hör till den, till exempel på en
ny maskin, och en neutral kopia förblir spärrad. En hel databas som läggs tillbaka på samma maskin kräver inget svar när
vaktfilen finns kvar: raderingar som gjorts efter ögonblicksbilden tillämpas igen vid start.

Det här garanteras inte: raderad data finns kvar i backupfiler som skrevs före raderingen tills de gallras (30 dagar som
förval, längre för de fem senaste och för kopior du har någon annanstans). Utan en parkopplad telefon känns en gammal
diskavbild av både databasen och tillståndskatalogen inte igen som gammal, och inte heller en databasdump som flyttas
till en annan maskin tillsammans med en gammal kopia av den katalogen. PostgreSQL tar inte bort raderade byte från
disken direkt.

**Hindsight-minnet** ingår inte i någon av kopiorna ovan. Arkivera det för hand genom att stoppa Hindsight en stund och
packa volymen med tar från den låsta imagen själv. Arkivet är inte krypterat: det innehåller hela minnet i klartext och
skrivs därför läsbart bara för dig (`umask 077`); förvara det på krypterad lagring. `tools/work.sh backup` (jobbpaketet)
gör samma kopia men krypterar den med egen nyckel, som `hindsight-<tid>.tar.gz.enc`, så använd den om du kör jobbpaketet:

```bash
C="docker compose --env-file selfhost.env --profile memory"
$C stop hindsight
(umask 077; docker run --rm --network none -v sidekick_hindsight_pg0:/src:ro \
  --entrypoint tar "$($C config --images | grep vectorize-io/hindsight)" -C /src -czf - . > hindsight-$(date +%Y%m%d).tar.gz)
$C start hindsight
```

För att återställa arkivet: stoppa allt som använder minnet, töm volymen och packa upp arkivet i den med samma låsta
image, och starta sedan igen. Kontrollera att `docker volume ls` visar `sidekick_hindsight_pg0` och att imagen som det
första kommandot skriver ut är den Hindsight-image du kör; steget som tömmer och packar upp raderar det som ligger i
volymen:

```bash
C="docker compose --env-file selfhost.env --profile memory"
$C stop api memory-worker hindsight
$C config --images | grep vectorize-io/hindsight
docker run --rm -i --network none -v sidekick_hindsight_pg0:/dst --entrypoint sh \
  "$($C config --images | grep vectorize-io/hindsight)" \
  -c 'find /dst -mindepth 1 -delete && tar -C /dst -xzf -' < hindsight-YYYYMMDD.tar.gz
$C up -d hindsight memory-worker api               # med --profile vps om du använder den
```

Kontrollera att Hindsight blir frisk (`docker compose --env-file selfhost.env --profile memory ps`) och att minnet svarar
i Claude. Den [releaseövningen](../maintainers/release-drill.sv.md) kör båda riktningarna mot en riktig Hindsight-volym (en markörfil i den, inte en minnesbank som läses tillbaka genom Hindsight).
