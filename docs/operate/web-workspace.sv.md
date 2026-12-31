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
