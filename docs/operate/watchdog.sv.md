# Få veta när servern ligger nere

[English](watchdog.md)

<!-- description: En liten vakt som säger till när den publika adressen, databasen, en worker eller backupen slutar fungera, eller när hela maskinen är borta. -->

En liten vakt som säger till när den publika adressen, databasen, en worker eller backupen slutar fungera, och en dödmansgreppssignal för när hela maskinen är borta.

Efter en omstart av maskinen eller Docker kommer alla långlivade containrar tillbaka av sig själva (`restart: unless-stopped`), så länge Docker självt startar vid uppstart (`sudo systemctl enable docker`). En container som du själv har stoppat förblir stoppad. Vakten är till för allt annat: sådant som kommer tillbaka men inte fungerar, och backuper som tyst slutar tas. Den är valfri och avstängd tills du ställer in den. Den startar aldrig om eller ändrar något.

## Vad den kontrollerar

| Del i meddelandet | Vad som är fel |
| --- | --- |
| `public` | Adressen du anger svarar inte med 200. |
| `postgres`, `api`, `automation-worker` | Containern saknas, är stoppad, startar om eller är ohälsosam. De här tre krävs alltid. |
| `backup`, `push`, `memory-worker`, `hindsight` och andra tjänster | Detsamma, för varje annan långlivad container i projektet och för dem du namnger. En ohälsosam `backup`-tjänst betyder också att den senaste lokala backupen är för gammal. |
| `offsite-backup` | Den senaste [kopian utanför servern](offsite-backup.sv.md) är för gammal eller saknas, eller så har målet inte gått att läsa på ett dygn. Frågas en gång i timmen. |
| `docker` | Docker svarar inte, så containrarna kan inte kontrolleras. |
| `update` | `update.sh` har körts i mer än en timme. Medan den körs kontrolleras varken containrarna eller den publika adressen. |

En del räknas som nere när den misslyckas två kontroller i rad, så med en kontroll var femte minut får du veta det efter fem till tio minuter. Du får ett meddelande när den går ner och ett när den är tillbaka:

```
Sidekick: down: api, postgres
Sidekick: back up: api, postgres
```

Ett meddelande innehåller namnet, de orden (på engelska) och tjänsternas namn. Det innehåller ingen adress, ingen loggrad och inget du har skrivit.

## Vad den inte kan

**En vakt på samma maskin kan inte berätta att maskinen ligger nere.** Har servern ingen ström, inget nätverk eller en total krasch kan inget på den skicka ett meddelande. Till det behöver du något utanför: hjärtslaget nedan, eller en övervakningstjänst som frågar din publika adress.

## Ställ in den

Du behöver `python3` och `docker` på värden, och en användare som får köra `docker` utan `sudo`. Kör det här i `deploy/selfhost`:

```bash
cp watchdog.env.example watchdog.env
chmod 600 watchdog.env
```

Redigera `watchdog.env`. Ange minst den publika adressen och ett sätt att nå dig:

```bash
SIDEKICK_WATCHDOG_URL=https://<din-domän>/.well-known/oauth-protected-resource/mcp
SIDEKICK_WATCHDOG_SERVICES=backup
SIDEKICK_WATCHDOG_NTFY_URL=https://ntfy.sh/<ett-långt-slumpat-ämnesnamn>
```

Namnge i `SIDEKICK_WATCHDOG_SERVICES` varje profiltjänst du är beroende av. En container som finns kontrolleras ändå, men bara en namngiven rapporteras när den har tagits bort.

Prova sedan kanalerna, kör en kontroll och se vad den såg:

```bash
python3 -I watchdog.py test
python3 -I watchdog.py
python3 -I watchdog.py status    # exit 0 allt bra, 1 något är nere, 3 ingen färsk kontroll
```

En kontroll skriver ingenting om inget har ändrats.

## Kör den var femte minut

Med systemd kopierar du de två exempelfilerna, skriver in sökvägen till din utcheckning i tjänstefilen och slår på timern:

```bash
mkdir -p ~/.config/systemd/user
cp sidekick-watchdog.service.example ~/.config/systemd/user/sidekick-watchdog.service
cp sidekick-watchdog.timer.example ~/.config/systemd/user/sidekick-watchdog.timer
systemctl --user daemon-reload
systemctl --user enable --now sidekick-watchdog.timer
sudo loginctl enable-linger "$USER"    # så att den körs när du inte är inloggad
```

`journalctl --user -u sidekick-watchdog` visar vad som ändrats och när. Med cron i stället räcker en rad:

```cron
*/5 * * * *  cd /path/to/roadlake-sidekick/deploy/selfhost && python3 -I watchdog.py
```

## Vart meddelandena går

- **ntfy.** `SIDEKICK_WATCHDOG_NTFY_URL` är adressen till ett ämne. Använd en server som inte körs på den här maskinen, till exempel ntfy.sh. ntfy-servern i profilen `push` går ner tillsammans med allt annat, och appens token får bara skriva till appens egna ämnen. På en publik server fungerar ämnesnamnet som ett lösenord, så gör det långt och slumpat. För ett skyddat ämne lägger du token i en fil och anger den i `SIDEKICK_WATCHDOG_NTFY_TOKEN_FILE`.
- **Ett eget kommando.** `SIDEKICK_WATCHDOG_ALERT_COMMAND` körs med meddelandet på standard in, utan skal. Använd det för e-post, en chattwebhook eller vad du vill.

Du kan ange båda. Ett meddelande som ingen kanal tar emot provas igen vid nästa kontroll.

## Hjärtslaget: ett dödmansgrepp

Sätt `SIDEKICK_WATCHDOG_HEARTBEAT_URL` till adressen för en kontroll hos en tjänst utanför din maskin som väntar på regelbundna anrop, till exempel [healthchecks.io](https://healthchecks.io). Ge kontrollen en period på 5 minuter och en respittid på minst 10 minuter.

Vakten anropar adressen efter varje kontroll där inget är nere. Andra änden larmar därför när maskinen är avstängd eller saknar nät, när timern har stannat, och även när en del är nere och ditt eget meddelande inte kom fram.

## Inställningar

De står i `watchdog.env` bredvid `watchdog.py`, eller i miljön. De står inte i `selfhost.env`: API:et läser hela den filen och vägrar ett `SIDEKICK_`-namn det inte känner till.

| Inställning | Standard | Vad den gör |
| --- | --- | --- |
| `SIDEKICK_WATCHDOG_URL` | tom (kontrolleras inte) | Den publika adressen; bara 200 räknas, och en omdirigering följs inte. |
| `SIDEKICK_WATCHDOG_SERVICES` | tom | Profiltjänster som måste köra, kommaseparerade. |
| `SIDEKICK_WATCHDOG_NTFY_URL` | tom | Adressen till ett ntfy-ämne. |
| `SIDEKICK_WATCHDOG_NTFY_TOKEN_FILE` | tom | En fil med en åtkomsttoken till ntfy. Adressen måste då vara `https://`. |
| `SIDEKICK_WATCHDOG_ALERT_COMMAND` | tom | Ett kommando som läser meddelandet från standard in. |
| `SIDEKICK_WATCHDOG_HEARTBEAT_URL` | tom | Dödmansgreppet. |
| `SIDEKICK_WATCHDOG_FAILURES` | 2 | Antal kontroller i rad innan en del räknas som nere. |
| `SIDEKICK_WATCHDOG_NAME` | `Sidekick` | Namnet i meddelandena. |
| `SIDEKICK_WATCHDOG_PROJECT` | `sidekick` | Compose-projektet, om du startar stacken med `-p`. |
| `SIDEKICK_WATCHDOG_STATE_DIR` | `watchdog-state` bredvid skriptet | Var resultatet av den senaste kontrollen sparas. |

Hur gammal en kopia utanför servern får vara ställer du in med `SIDEKICK_OFFSITE_MAX_AGE_HOURS` i `offsite.env`.

## Vid underhåll

`update.sh` kräver inget av dig. Innan du tar ner stacken för hand eller återställer en backup stoppar du timern (`systemctl --user stop sidekick-watchdog.timer`) och startar den igen efteråt.
