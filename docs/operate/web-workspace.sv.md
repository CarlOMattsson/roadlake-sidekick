# Webbytan i din egen webbläsare

[English](web-workspace.md)

<!-- description: Slå på den valfria webbytan på din egen dator, logga in en webbläsare med en engångskod och återkalla den igen. -->

Webbytan visar Arbete och granskningskörningar i en webbläsare på din egen dator eller ditt eget privata nät. Den är en egen process på en egen port. Den är av tills du slår på den, och den har varken `/mcp` eller `/companion/v1/`.

Sidan öppnas på granskningen av en granskningskörning, och Arbete och Kontakter är ett tryck bort. Det är samma vyer som i Claude, och det Claude ändrar syns inom några sekunder. Tryck `?` för kortkommandon. Det finns ingen chatt på sidan: **Be Claude** ger dig en text att kopiera och klistra in i Claude. En av texterna startar en granskning.

## Slå på den

Självhostat, från `deploy/selfhost`:

```bash
docker compose --env-file selfhost.env --profile web up -d
```

Porten publiceras bara på `127.0.0.1:8765`. `update.sh` behåller en webbyta som körs vid uppdateringar.

Från en utcheckning: sätt `SIDEKICK_WEB_ENABLED=true` i `.env` och starta processen från repots rot:

```bash
uv run --project backend python -m sidekick.web
```

Adressen är `http://sidekick.localhost:8765`. Den har ett eget namn eftersom webbläsare inte håller isär kakor per port, så ett annat programs sida på `localhost` skulle få sessionskakan.

## Låt Claude se vad du har öppet

Då kan du säga ”den här” till Claude medan du arbetar på sidan. **Claude kan se vad du har öppet** i sidans översta rad är på från början och sparas i den webbläsaren. Sidan talar då om för servern vilket rum och vilken vy du har framme, vilken uppgift, vilket projekt, vilken process eller kontakt som är öppen och, i en granskning, vilken rad du står på. Den skickar bara id:n, aldrig titlar, sökningar eller det du skriver, och sparar ingen historik. Claude läser det med verktyget `get_open_view`, som bara visar poster anslutningen får läsa. Det är en ledtråd om vad du tittar på, aldrig ett godkännande.

För att kunna säga ”de jag har markerat” markerar du upp till 25 uppgifter i Arbete: i agendan, på statustavlan, under ett projekt eller en process eller bland de osorterade. Fönstret behöver vara minst 1 024 px brett, och du behöver en mus eller ett tangentbord.

- **Mus:** peka på en rad och tryck på den fyrkantiga rutan i slutet av raden. Den runda ringen i början markerar fortfarande uppgiften som klar. Ctrl-klick (Cmd på Mac) var som helst på raden markerar den också, och Skift-klick markerar alla rader från den senaste.
- **Tangenter:** `M` markerar raden du står på, Skift med uppåt- eller nedåtpil markerar flera i rad och Esc tar bort markeringarna.

En list längst ned på sidan säger hur många som är markerade och om Claude kan se dem. **Be Claude** i den har en text att kopiera; inget skickas åt dig. De markerade uppgifternas id:n går till servern bara medan delningen är på. Markeringarna är kvar medan Claude ändrar uppgifterna. De försvinner när du väljer en annan vy eller ett annat rum, eller laddar om sidan.

Verktyget visas bara där API-processen har `SIDEKICK_WEB_ENABLED=true`. Från en utcheckning räcker raden i `.env` ovan. Självhostat: lägg `SIDEKICK_WEB_ENABLED=true` i `selfhost.env` och kör `up`-kommandot igen, eftersom `--profile web` bara sätter den för webbprocessen. Claude läser en ny verktygslista när du startar en ny konversation.

Har du flera flikar är det bara den du använde senast som talar om vad som är öppet. Det går inte längre att läsa fem minuter efter att den sidan senast syntes, och själva raden tas bort inom ungefär en timme av bakgrundsarbetaren. Den tas bort direkt när du stänger av delningen, stänger den fliken eller loggar ut webbläsaren.

## Logga in en webbläsare

Skapa en kod. Den gäller i tio minuter och bara en gång, och en ny ersätter en oanvänd.

```bash
docker compose --env-file selfhost.env exec web python -m sidekick.companion.cli pair-browser --label "Kitchen laptop"
```

Från en utcheckning:

```bash
uv run --project backend python -m sidekick.companion.cli pair-browser --label "Kitchen laptop"
```

Kommandot visar koden och en länk med koden efter `#`, en del av adressen som webbläsaren aldrig skickar till en server. Ge ingetdera till någon annan. Fem fel koder i minuten från en adress, och sedan två till, får svar innan servern ber dig vänta. Alla adresser tillsammans har också en gräns, så många adresser ger inte obegränsat många gissningar.

En inloggad webbläsare är inloggad i 30 dagar och loggas ut efter 7 dagar utan användning. Har du ändringar som inte är sparade frågar sidan innan du loggar ut, laddar om eller stänger fliken.

## Återkalla en webbläsare

Vilket som helst av detta loggar ut webbläsaren vid nästa anrop:

- **Kontroll > Anslutningar** i Sidekick-appen i Claude eller på telefonen, där den heter **Webbläsare**.
- Kommandoraden: `list-browsers` och sedan `revoke-browser --session-id <id>`, på samma sätt som `pair-browser`.
- Att logga ut i webbläsaren.

## Använd den från en annan av dina datorer

Vanlig HTTP fungerar bara för den egna datorn; processen startar inte med en annan `http`-adress. Sätt en HTTPS-proxy som bara dina egna enheter når framför porten och ange dess adress. Med Tailscale Serve väljer du till exempel en annan port än 443, 8443 och 10000, som Tailscale Funnel kan publicera på hela internet:

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:8765
```

```bash
SIDEKICK_WEB_ORIGINS=https://box.example.ts.net:8444
```

Ange flera adresser med kommatecken, till exempel för att behålla `http://sidekick.localhost:8765`. Publicera aldrig porten med Funnel, en publik omvänd proxy eller en router.

### Räkna varje dator bakom proxyn för sig

Bakom en proxy har alla datorer proxyns adress, så de delar på en gräns för fel koder, och en av dem kan få de andra att vänta. Räkna dem var för sig genom att ange den adress som webbytan ser att proxyn ansluter från:

```bash
SIDEKICK_WEB_TRUSTED_PROXIES=127.0.0.1
```

`127.0.0.1` är rätt för en proxy på samma dator som en process startad från en utcheckning. Den självhostade tjänsten körs i en container och ser i stället gatewayen i sitt Docker-nät:

```bash
docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' sidekick_web
```

Den adressen kan ändras när nätet skapas på nytt, till exempel efter `docker compose down`; tills du har uppdaterat inställningen delar alla datorer på en gräns igen. Varje program på datorn som når porten har då samma adress och kan uppge sig vara vilken besökare som helst. Gränsen för alla adresser tillsammans gäller ändå.

**Ange bara proxyn, aldrig ett nät där besökarna också finns.** En adress i listan blir trodd om vem besökaren är. Anger du ett helt nät, till exempel `192.168.1.0/24`, och besökarna också finns i det, kan vem som helst av dem skicka en påhittad `X-Forwarded-For` och få en ny gräns för fel koder för varje adress de hittar på.

Inställningen tar IP-adresser och nät, skilda med kommatecken. Den är tom från början, och då läses ingen vidarebefordrad rubrik. Ett anrop från någon annan adress behåller sin egen adress oavsett vad rubrikerna säger. Proxyn måste själv sätta `X-Forwarded-For` eller lägga till i den, aldrig bara föra vidare det en besökare skickade. Tailscale Serve ersätter den. Ett värde där som inte är en IP-adress räknas som proxyns egen adress.

`SIDEKICK_WEB_ALLOW_WIDE_BIND` låter processen lyssna på mer än den egna datorn. Den självhostade tjänsten sätter den, eftersom dess port bara publiceras på `127.0.0.1`. Lämna den annars osatt.

## Vad som skyddar den

- Webbläsaren kan bara anropa en fast lista av verktyg. Att skicka svar, köra AI-arbete eller automationer och att administrera finns inte på den.
- Sessionskakan kan inte läsas av ett skript på en sida och skickas aldrig från en annan webbplats.
- En ändring kräver att anropet kommer från webbytans egen sida: adressen, ursprunget och en rubrik kontrolleras, och inget annat ursprung får läsa ett svar.
- Sessionen fungerar ingen annanstans: inte som personlig token, inte som en telefons inloggning, och de fungerar inte här.

Den kan inte skydda mot ett program som redan körs som du på din dator.

## Om en webbläsare inte hittar adressen

Chrome, Edge och Firefox tolkar `sidekick.localhost` som den egna datorn. En webbläsare som inte gör det kan använda `http://127.0.0.1:8765` om du lägger till den i `SIDEKICK_WEB_ORIGINS`; då får även andra lokala programs sidor på `127.0.0.1` kakan.
