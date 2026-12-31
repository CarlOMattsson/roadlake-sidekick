# Para ihop en klocka

[English](pair-watch.md)

<!-- description: Öppna parkoppling i tio minuter, jämför den korta koden på klockan och godkänn den på servern. Klockan ser dagens uppgifter och inköp. -->

Öppna parkoppling i tio minuter, jämför den korta koden på klockan och godkänn den på servern. Ingen behöver skriva en
lång kod på en klocka.

:::note
Det här är serverns del. Klockappen är inte släppt ännu, så det finns inget att installera från den här sidan i dag.
:::

## Innan du börjar

- Companion-rutterna är på: `SIDEKICK_COMPANION_ENABLED=true`, precis som för telefonen. Se
  [Bygg, installera och para ihop Android](pair-android.sv.md).
- Med en egen Caddy kopierar du `deploy/selfhost/Caddyfile.example` över din `Caddyfile` igen. En äldre kopia skickar
  inte vidare de två nya sökvägarna.

## Para ihop

Kör kommandona från `deploy/selfhost` på servern. Från en utcheckning ersätter du allt före `python` med
`uv run --project backend`.

1. Öppna parkoppling. Den stängs av sig själv efter 10 minuter.

   ```bash
   docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli open
   ```

2. Tryck **Parkoppla** på klockan. Den visar en kod med åtta bokstäver, till exempel `BDFG-HJKL`.
3. Godkänn den koden. Stora eller små bokstäver, mellanslag och bindestrecket spelar ingen roll.

   ```bash
   docker compose --env-file selfhost.env exec api python -m sidekick.companion.cli approve BDFG-HJKL --preset watch
   ```

4. Läs vad kommandot visar: namnet enheten ger sig själv, hur länge sedan den frågade och vad den kommer att få göra.
   Svara `ja` bara om samma kod syns just nu på klockan du har på dig.

Klockan kopplas inom några sekunder. Alla andra svar avvisar enheten, och då kopplas inget.

## Om någon skickar dig en kod

Svara nej. Koden säger vilken enhet som frågar, inte att enheten är din. Den som får dig att godkänna sin kod får en
enhet på din server. Kommandot varnar också när fler än en enhet väntar, vilket är ovanligt: svara nej och börja om.

## Vad klockan får göra

Förvalet `watch` ger de här rättigheterna och inget annat:

| Rättighet | Vad den tillåter |
| --- | --- |
| `companion:today:read` | Läsa dagens och försenade uppgifter: titel, projekt och tid, inga anteckningar. |
| `companion:tasks:complete` | Bocka av och återöppna uppgifter och steg. |
| `companion:tasks:reschedule` | Flytta en uppgift till en annan dag. Inget annat i uppgiften ändras. |
| `companion:shopping:read` och `companion:shopping:write` | Läsa, lägga till, ändra och bocka av varor, och flytta dem till papperskorgen. |

Den kan inte läsa dagboken, kontakter, projekt eller anteckningar på uppgifter, och den kan inte använda kopplingen som
Claude använder.

## Återkalla en klocka

Inloggningen gäller i 30 dagar och förnyas av klockan. `--device-days` på `approve` sätter en annan längd, högst 90
dagar. Om klockan är borta listar du enheterna och återkallar den:

```bash
docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli list
docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli revoke --device-id <id>
```

## Om det inte fungerar

| Du ser | Trolig orsak |
| --- | --- |
| `409` `pairing_closed` på klockans anrop | De 10 minuterna har gått, eller så har en enhet precis godkänts. Kör `open` igen. |
| "Ingen väntande enhet har den koden" | Koden är felskriven eller har gått ut, eller så kördes `open` igen efter att klockan frågade. Börja om på klockan. |
| "En annan ägare har parkopplingen öppen" | Servern har flera ägare och en av dem parkopplar. Vänta så många minuter som den säger. |
| `429` på klockans anrop | För många anrop. Sökvägarna för parkoppling svarar vem som helst, så skräpanrop från andra kan använda upp gränsen en stund, även den på 300 i minuten för alla adresser tillsammans. Många adresser kan fortfarande fördröja en ny parkoppling. Vänta så många sekunder som `Retry-After` anger och försök igen. Om fönstret är fullt (50 förfrågningar) kör du `open` igen. Enheter som redan är kopplade påverkas inte. |
| `404` på klockans anrop | `SIDEKICK_COMPANION_ENABLED` är inte `true`, eller så skickar proxyn inte vidare sökvägarna. |
