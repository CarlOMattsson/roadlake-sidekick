# Anslut Claude

[English](connect-claude.md)

<!-- description: Lägg till din server som en anpassad connector i Claude och logga in med GitHub. Här bestämmer du också vilka scopes sessionen får, och hur du tar bort åtkomst. -->

Lägg till din server som en anpassad connector i Claude och logga in med GitHub. Här bestämmer du också vilka scopes sessionen får, och hur du tar bort åtkomst.

Claude loggar in på din server via GitHub, men det är Sidekick som avgör vem som släpps in: bara de
GitHub-konton som står i `SIDEKICK_MCP_OAUTH_ALLOWED_IDENTITIES`.

**Registrera en OAuth-app hos GitHub** (GitHub, Settings, Developer settings, OAuth Apps, New OAuth App):

- Homepage URL: `https://<your-domain>`
- Authorization callback URL: `https://<your-domain>/mcp/auth/callback`

`<your-domain>` är värdnamnet i `SIDEKICK_MCP_PUBLIC_BASE_URL`, som också är OAuth-utfärdaren. Med profilen `tailscale` är
det nodens Funnel-namn, `<värdnamn>.<ditt-tailnet>.ts.net` (se [Första starten på en server](../start/self-hosted-server.sv.md#första-start)).

- Generera en klienthemlighet. Lägg Client ID och hemligheten i `SIDEKICK_MCP_OAUTH_GITHUB_CLIENT_ID` och
  `SIDEKICK_MCP_OAUTH_GITHUB_CLIENT_SECRET`. Sidekick ber inte GitHub om några andra rättigheter än att få veta
  vem du är.

**Lägg till anslutningen i Claude.** Serveradressen är `https://<your-domain>/mcp` (utan avslutande
snedstreck, samma värd som i `SIDEKICK_MCP_PUBLIC_BASE_URL`). Öppna Settings och sedan Connectors i Claude och
välj att lägga till en anpassad anslutning (custom connector). Menynamnen varierar med Claude-version och
abonnemang; i Team- och Enterprise-abonnemang lägger en organisationsägare till den först; se
[Anthropics guide till anpassade anslutningar](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
Ge den ett namn, till exempel "Sidekick", och klistra in adressen. Ange inget OAuth-klient-id och ingen
hemlighet under Advanced settings: Claude registrerar sig själv hos servern. Som förval godtas bara Claudes
egen callback (`https://claude.ai/api/mcp/auth_callback`) som omdirigering.

**Första inloggningen.** Välj Connect. Claude öppnar din servers samtyckessida, som ber dig godkänna
anslutningen. Godkänn den och logga sedan in med det GitHub-konto vars id du angav. Du hamnar i Claude igen,
med anslutningen på plats. Ett GitHub-konto som inte står i listan nekas efter inloggningen. Kontrollera
genom att be Claude om något som Sidekick har, till exempel "Vilka uppgifter har jag öppna?".

**Fäst Sidekick i sidofältet.** Sidekick märker sin startvy som en ingång, så att Claude kan visa den på
[sidan Artifacts](https://claude.ai/artifacts). Därifrån öppnar du Sidekick utan att skriva någon prompt, och du kan
fästa appen i sidofältet. Det kräver:

- fjärranslutningen (custom connector) ovan, ansluten och inte blockerad (en lokal stdio-process visas inte);
- den sammanslagna Claude-upplevelsen, där chatt och Cowork är ett (erbjuder meddelanderutan fortfarande valet **Chat**
  eller **Cowork** har ditt konto den inte); i Team- och Enterprise-abonnemang måste organisationen tillåta det.

Efter en uppdatering av servern kan det dröja upp till ungefär två timmar innan ändringen syns. Vill du se den direkt:
öppna [dina anslutningar](https://claude.ai/customize/connectors/yours), välj Sidekick, öppna menyn med tre punkter och
välj **Refresh tools list**. Claude kan be om ditt godkännande innan vyn öppnas. Detta följer
[Anthropics beskrivning av ingångar](https://claude.com/docs/connectors/building/mcp-apps/entry-points) och är inte
provat i riktiga Claude än.

**Vad sessionen får göra.** En scope är en behörighet som servern kontrollerar vid varje anrop.
`SIDEKICK_MCP_OAUTH_SCOPES` bestämmer vilka scopes connectorn får, oavsett vad klienten ber om och vad GitHub säger. Här
står förvalet och dess gränser, på ett ställe:

| Connectorn får | Scopes |
| --- | --- |
| Som förval (inställningen tom eller osatt) | Läs- och skrivrätt i alla rum som är på, Dagboken inräknad; `automation:read` och `automation:write`; med rummet Kommunikation på även `communications:deliver` |
| Bara om din lista namnger den | `license:write` |
| Aldrig som förval, och inte avsedda för den här connectorn | `ai:run` och `automation:run`, som hör till en rutins eller en kodagents egen token |

Rum som är avstängda (`SIDEKICK_ENABLED_ROOMS`) tar med sig sina scopes från sessionen. Att godkänna ett svar eller en
automation kräver fortfarande ditt tryck i appen, inte ett scope.

**Snäva in eller utöka.** En lista du sätter *ersätter* förvalet: sessionen får exakt de scopes, så namnge allt du vill
ha. I `selfhost.env.example` ligger en snäv lista bortkommenterad; avkommentera den för att bara ge läsrätt till projekt,
uppgifter, kontakter och inköp. En `selfhost.env` som kopierats från ett tidigare exempel kan ha en sådan lista aktiv, så
kontrollera raden. Varje rum har ett `:read`- och ett `:write`-scope (ange båda, till exempel
`projects:write,projects:read`, när Claude ska kunna läsa och ändra); [scope-referensen](../reference/scopes.md) listar
alla.

- `license:write` låter appen ange instansens licensnyckel och låter också Claude lista dina andra inloggningar
  (personliga token, parade telefoner och webhook-token) och återkalla vilken som helst av dem, vilket inte går att
  ångra. Lägg bara till det om du vill det.
- `communications:deliver` låter Claude hämta texten i ett svar du har godkänt i appen och notera hur det gick. Sidekick
  skickar ingenting självt och kan inte hindra Claude från att skicka med en annan connector, så behåll den connectorns
  egen bekräftelse före sändning och ge aldrig detta scope till en rutin eller en kodagent. Beviset för att du tryckte i
  appen skiljer på OAuth, personliga token och stdio, men inte på två personliga token, så räkna varje token med
  `communications:write` som en som kan handla i ditt namn.
- `tasks:propose` låter Claude, tillsammans med `tasks:read`, utreda dina öppna uppgifter i en granskningskörning och
  föreslå ett utslag för var och en. Ingen uppgift ändras: godkänna, ändra och avvisa gör du i appen och det kräver
  `tasks:write`. En tom inställning omfattar den, också för en connector som du redan har lagt till, så snart API:et
  har startats om; du behöver inte göra något. En egen lista omfattar den inte: lägg till `tasks:propose` i listan och
  skapa om API:et. En personlig token får
  aldrig nya scopes: vill du använda detta med en sådan får du skapa en ny. Den får bara de scopes du anger, så ge den
  både `--scope tasks:read` och `--scope tasks:propose`, och alla andra scopes som den gamla hade. I Claude erbjuder
  Sidekick att godkänna flera rader på en gång bara på en dator (högst 25 rader i ett kapitel som inte behöver läsas
  var för sig). En parkopplad telefon eller klocka kan aldrig få ett gruppgodkännande.
- En lokal stdio-process (Claude Desktop) begränsas inte av inställningen: den har alla scopes för de rum som är på.

Skapa om API:et efter en ändring (`docker compose --env-file selfhost.env up -d --force-recreate api`). Om Claude inte
märker ändringen: ta bort anslutningen och lägg till den igen.

Ett svar kan ha bilagor uppräknade, eller vara tänkt som ett utkast som Claude sparar i mejltjänsten så att du skickar det
själv. Ditt godkännande täcker då det valet och varje fils namn, typ, storlek och kontrollsumma. Uppgifterna är vad Claude
anger: Sidekick tar aldrig emot eller öppnar någon fil och kan därför inte veta om filen som skickas är den du godkände. Appen
erbjuder godkännande av ett sådant svar bara när den kan visa allt.

**Långsamma klienter.** API:et ger en publik begäran en enda tidsgräns för att hela kroppen ska hinna fram, så en klient
som droppar byte för byte får `408 Request Timeout` i stället för att binda en arbetare:
`SIDEKICK_BODY_READ_TIMEOUT_SECONDS` (förval 30) för begäranden i allmänhet och den kortare
`SIDEKICK_OAUTH_BODY_READ_TIMEOUT_SECONDS` (förval 10) för OAuth-formulären. Båda anges i sekunder, över 0 och högst 300,
och är utkommenterade i `selfhost.env.example`. Höj en av dem bara om en legitim klient på en mycket långsam
uppkoppling nekas, och skapa sedan om API:et.

**Överbelastning och gissade nycklar.** Två begränsningar i minnet skyddar API:et mot klienter som kostar det mer än de
kostar avsändaren. Begärandekroppar hålls i minnet tills de är kompletta; högst `SIDEKICK_MAX_BUFFERED_REQUESTS` (förval
32, 1 till 1024, upp till 1 MiB vardera) får vara på väg in samtidigt, och en begäran som möter fullt får `503` med
`Retry-After: 1`. En plats frigörs när kroppen är komplett, inte när begäran besvarats, eftersom ett MCP-svar kan stå
öppet länge. En fjärdedel av platserna hålls tillbaka för bärartokens som API:et har verifierat den senaste timmen, så att
anonyma klienter som öppnar många långsamma kroppar inte kan svälta dina anslutna klienter. Att kontrollera en bärartoken kostar en databasfråga, så misslyckade försök (svar 401) räknas i en glidande
minut: efter `SIDEKICK_FAILED_AUTH_PER_CLIENT_PER_MINUTE` (förval 10) från en klientadress, eller
`SIDEKICK_FAILED_AUTH_GLOBAL_PER_MINUTE` (förval 60) från alla klienter tillsammans, får ytterligare begäranden med en
okänd token `429` med `Retry-After` innan databasen berörs. En token som API:et verifierat den senaste timmen stryps
aldrig (timmen förnyas vid varje användning), så dina anslutna klienter fortsätter fungera under en attack.
`SIDEKICK_FAILED_AUTH_RESERVE_PER_MINUTE` (förval 5, 0 stänger av) släpper igenom så många begäranden per minut med okänd
token oavsett, så ditt första giltiga anrop efter en omstart av API:et, eller efter en timmes tystnad, når API:et inom
sekunder även under en pågående attack (en angripare kan förbruka reserven, så en klient kan behöva några försök).
Bakom en tunnel som Tailscale Funnel delar alla besökare adress och ingen vidarebefordrad rubrik litas på, så
per-klientgränsen blir lika med den globala och det är den globala gränsen och reserven som skyddar dig. Eftersom en
slut budget ger `429` för okända token men `401` eller lyckat svar för kända kan en klient skilja en nyligen använd token
från en gissning; det är ofarligt för de slumpmässiga 256-bitarstoken som Sidekick utfärdar. Alla fyra inställningarna
är utkommenterade i `selfhost.env.example`; sänk dem bara om du vill ha ett snävare skydd, och höj dem om många
legitima klienter skriver fel token samtidigt.

**Ta bort åtkomst.**

- En person: ta bort personens post ur `SIDEKICK_MCP_OAUTH_ALLOWED_IDENTITIES` och skapa om API:et enligt ovan.
  Personens sessioner slutar fungera då, inte först när de löper ut. API:et minns en lyckad GitHub-kontroll i
  `SIDEKICK_MCP_OAUTH_UPSTREAM_CACHE_SECONDS` (förval 300, fem minuter; högst 3600; `0` frågar GitHub vid varje anrop), och
  när containern skapas om rensas det minnet.
- Stäng ute en person direkt och för gott: `docker compose --env-file selfhost.env run --rm -T api sidekick-admin disable-user --user-id <UUID>`.
  Till skillnad från stegen ovan kontrolleras det vid varje anrop. Att bara skapa om API:et räcker inte för att stänga
  ute någon: en person som fortfarande står i listan och vars GitHub-inloggning fortfarande är giltig släpps in igen.
  För att en återkallad GitHub-auktorisering ska gälla direkt: återkalla den hos GitHub (nedan) och skapa om API:et, så
  töms minnet av tidigare GitHub-kontroller:

  ```bash
  docker compose --env-file selfhost.env up -d --force-recreate api
  ```

- Alla sessioner på en gång: byt `SIDEKICK_MCP_OAUTH_SIGNING_KEY` och skapa om API:et. Varje klient måste logga in igen.
- Ta också bort anslutningen i Claude, och återkalla OAuth-appen hos GitHub under Settings, Applications,
  Authorized OAuth Apps.
- Personliga åtkomsttoken gäller inte för den här stacken. Guiden kör `SIDEKICK_MCP_AUTH_MODE=github_oauth`, och i det
  läget accepterar `/mcp` bara GitHub-inloggningen som beskrivs ovan: en token från `sidekick-admin create-token` nekas
  med `401 invalid_token`, utan reservväg. Token fungerar bara i `SIDEKICK_MCP_AUTH_MODE=pat`, det lokala
  utvecklarläget ([QUICKSTART.md](../../QUICKSTART.md)), där ingen GitHub-inloggning finns. Vilket läge som
  gäller avgörs av den enda inställningen; det andra lägets inloggningsuppgifter fungerar aldrig.
  `sidekick-admin list-tokens --user-id <UUID>` och `revoke-token --token-id <ID>` (körs som kommandona ovan) hanterar
  token i utvecklarläget.
