# Kommunikation

[English](communications.md)

<!-- description: Kommunikation håller reda på samtal som väntar på dig och svar du godkänner innan Claude skickar dem. Sidekick hämtar och skickar aldrig något själv. -->

Kommunikation är rummet för det som väntar på dig i mejl och chatt: ett svar du är skyldig, ett beslut, en uppföljning. Rummet har dina arbetsanteckningar om samtalen, inte samtalen.

**Sidekick hämtar aldrig och skickar aldrig ett meddelande.** Sidekick har ingen åtkomst till din mejl eller chatt. Claude läser dem med sina egna connectors och noterar i Sidekick vad som behöver dig. Ett svar går också ut genom Claudes connector, och bara efter att du har godkänt det i appen.

![Rummet Kommunikation med ärenden grupperade under Väntar på mig, Väntar på andra och För kännedom.](../images/rooms/communications-queue.png)

*Simulerad värd, påhittade data*

## Slå på rummet

Rummet är av som förval. Lägg till `communications` i `SIDEKICK_ENABLED_ROOMS` på servern och skapa om API:et. Rummet finns sedan under "Mer".

```bash
docker compose --env-file selfhost.env up -d --force-recreate api
```

## Det här visar rummet

- **Ärenden**, en rad per samtal du följer, grupperade efter vems tur det är: "Väntar på mig", "Väntar på andra" och "För kännedom".
- **Flikar** för Öppna, Senare och Lösta.
- En rad längst ned som säger vad listan är: "Här finns bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt."

## Få in de första ärendena

Be Claude, med en connector för mejl eller chatt ansluten i Claude:

> Notera vad som väntar på mig i min e-post.

Claude lägger in ett ärende per samtal, med en kort rubrik med egna ord. Vill du lägga in ett själv trycker du på + och skriver en rubrik under "Nytt ärende".

## Arbeta med ett ärende

Öppna ett ärende för att se och ändra det.

- "Behöver" säger vad det kräver av dig: ett svar, ett beslut eller en uppföljning. "Vem agerar" säger vems tur det är.
- "Följ upp" sätter en dag att komma tillbaka till det.
- "Arbetsanteckning" är för dina egna ord. Klistra inte in meddelandetext där.
- "Kopplat till" kopplar ärendet till en kontakt, ett projekt eller en uppgift.
- "Löst" stänger det, och "Senare" lägger undan det till en dag du väljer. Ringen i listan löser ett ärende direkt.

## Skriv och godkänn ett svar

Be Claude skriva ett svarsutkast, eller tryck på "Skriv utkast". Både du och Claude kan ändra texten. "Markera som klart" säger att det är klart att läsa igenom.

*Inte släppt än:* själva godkännandet. Rummet visar svaret så som det skulle gå iväg, med mottagare, ämne, tråd och eventuella bilagor, och du väljer en av två knappar.

- "Godkänn att skicka": Claude får skicka exakt det här svaret.
- "Godkänn att lägga som utkast": Claude får lägga det som utkast hos mejltjänsten, och du skickar det själv därifrån.

Inget skickas när du godkänner. Efteråt ber du Claude skicka det, med "Be Claude skicka" eller med egna ord. Claude får den godkända texten en gång och skickar den genom sin egen connector.

- Godkännandet gäller i 24 timmar och för exakt det svar du läste. Varje ändring av texten, mottagarna, ämnet, tråden eller bilagorna tar tillbaka det, och rummet säger vad som ändrades.
- Ett svar godkänns i taget. Claude kan inte godkänna, och det går inte att godkänna flera på en gång.
- Bilagor, högst 10, visas som filnamn, typ och storlek. Sidekick tar aldrig emot filerna och kan därför inte avgöra om filen som skickas är den du godkände.

## En återkommande genomgång

"Skapa återkommande genomgång" gör ett färdigt samtal som dyker upp i [Start](start.sv.md) varje vardag från 08.30. När du startar det går Claude igenom din mejl och chatt, lägger in ärenden och skriver utkast. Inget skickas.

## Det här ber du hellre Claude om

- Gå igenom en inkorg eller en kanal och notera vad som väntar på dig.
- Skriva ett svarsutkast, eller skriva om ett i en annan ton.
- Kontrollera i källan om ett svar skickades, när rummet säger att det är oklart.

## Gränser värda att känna till

- Godkännandet är ett steg i hur du och Claude arbetar, inte ett lås. Sidekick ser inte vad Claude skickar och kan inte hindra Claude från att skicka med sin egen connector. Låt den connectorns egen bekräftelse före sändning vara på.
- Vad som hände med ett svar (skickat, misslyckat, lagt som utkast) är det Claude rapporterar. Sidekick kan inte titta i din inkorg.
- Sidekick sparar ingen kopia av dina meddelanden. För Gmail och Outlook kan rummet behålla ett kort utdrag intill ett ärende i högst 24 timmar, när `SIDEKICK_COMMUNICATIONS_CONTEXT` anger källan (inte släppt än). Texten i ett skickat svar raderas efter 24 timmar om inte den inställningen anger källan.
- En parad telefon kan godkänna ett svar. Den skickar aldrig ett.

## Scopes som rummet behöver

| För att | Scopes |
| --- | --- |
| Läsa ärenden och utkast | `communications:read` |
| Lägga in och ändra ärenden, skriva utkast | `communications:write` |
| Låta Claude hämta ett godkänt svar för att skicka | `communications:deliver` |

Att godkänna kräver ditt tryck i appen, inte ett scope. [Läs hur du ändrar vad sessionen får göra](../operate/connect-claude.sv.md).
