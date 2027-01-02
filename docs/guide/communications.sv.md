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

- **Ärenden**, en rad per samtal du följer, grupperade efter vems tur det är: "Väntar på mig", "Väntar på andra" och "För kännedom". Under "Väntar på mig" kommer det som brådskar först: ett svar som inte skickades, ett där det är oklart, ett godkännande som gått ut eller som en ändring tagit tillbaka, ett svar som är godkänt men inte skickat, en försenad uppföljning och sedan svar att godkänna och svar sparade som utkast i tjänsten. Varje sådant säger det på en egen rad. Därefter kommer ärenden som bara väntar på dig, närmaste uppföljningsdag först och sedan de utan dag, senast ändrade först. Under "Väntar på andra" kommer närmaste återkomstdag först, sedan de utan dag, längst väntan först.
- Ett skickat svar flyttar själv ärendet till "Väntar på andra", med dagen det har väntat sedan.
- **Sök**, i rummets huvud eller med tangenten `/`, hittar ett ärende på titel, person, projekt eller uppgift bland dem som listan har läst in.
- **Flikar** för Öppna, Senare och Lösta.
- *Ännu inte släppt:* Sidekick räknar själv ut vems tur det är. Ett svar som har skickats flyttar ärendet till "Väntar på andra" tills du eller Claude lämnar tillbaka det till dig. Ett misslyckat eller oklart utfall, ett godkännande som gått ut eller dragits tillbaka, ett godkänt svar som du ännu inte bett Claude skicka, en uppföljningsdag som kommit och ett utkast att granska lägger det hos dig, i den ordningen. En sändning som misslyckas eller blir oklar efter att du lagt ärendet på senare lyfter fram det igen. Att kassera ett svar med oklart utfall utreder inget: ärendet säger det tills Claude har kontrollerat källan. "Öppna igen" lämnar tillbaka ett löst ärende till dig, medan "Ångra" direkt efter "Löst" lägger det där det var. Ändrar Claude en text du har skrivit säger rummet att den har ändrats innan du kan godkänna den.
- En rad under listan som säger vilka källor en genomgång har täckt. Utfälld säger den vad listan är: "Här finns bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt."

## Få in de första ärendena

Be Claude, med en connector för mejl eller chatt ansluten i Claude:

> Notera vad som väntar på mig i min e-post.

Claude lägger in ett ärende per samtal, med en kort rubrik med egna ord. Vill du lägga in ett själv trycker du på + och skriver en rubrik under "Nytt ärende".

## Arbeta med ett ärende

Öppna ett ärende för att se och ändra det.

- "Arbetsanteckning" är för dina egna ord. Klistra inte in meddelandetext där.
- "Löst" stänger det. Ringen i listan löser ett ärende direkt.
- "Väntar på andra" säger att någon annan har nästa drag. Ärendet kommer tillbaka till dig om tre vardagar, eller en dag du väljer. När de har svarat trycker du på "De har svarat". Vill du påminna trycker du på "Skriv en påminnelse".
- "Senare" lägger undan ärendet till en dag du väljer.
- "Gör en uppgift" skapar en uppgift med ärendets titel, projekt och kontakt och kopplar den. "Ångra" lägger uppgiften i papperskorgen.
- "Sortering och kopplingar" har vad ärendet behöver, vem som agerar och kopplingar till en kontakt, ett projekt eller en uppgift som redan finns.

## Skriv och godkänn ett svar

Be Claude skriva ett svarsutkast, eller tryck på "Skriv utkast". Både du och Claude kan ändra texten. "Markera som klart" säger att det är klart att läsa igenom.

Där utkastet står kan du också ändra mottagare och ämne, eller trycka på "Be Claude ändra" och säga hur. Varje ändring tar tillbaka ett godkännande. Har Claude ändrat mottagare eller ämne samtidigt som du visas båda versionerna, och du väljer en.

*Inte släppt än:* själva godkännandet. Ett tryck på ett ärende med ett svar att godkänna öppnar svaret, med det du svarar på ovanför: din anteckning och, när det finns kvar, det senaste utdraget ur källan. Rummet visar svaret så som det skulle gå iväg, med mottagare, ämne, tråd och eventuella bilagor. Knappen står längst ned på skärmen, eller efter svaret där fönstret är för lågt för båda. Den heter "Läs vidare" och leder genom svaret tills allt har synts, och blir då en av två.

- "Godkänn att skicka": Claude får skicka exakt det här svaret.
- "Godkänn att lägga som utkast": Claude får lägga det som utkast hos mejltjänsten, och du skickar det själv därifrån.

Inget skickas när du godkänner. Efteråt ber du Claude skicka det, med "Be Claude skicka" eller med egna ord. På en Androidtelefon lämnar knappen över instruktionen till Claude-appen, eller till delningsmenyn om den appen inte är installerad, och du skickar den där. Claude får den godkända texten en gång och skickar den genom sin egen connector.

- Godkännandet gäller i 24 timmar och för exakt det svar du läste. Varje ändring av texten, mottagarna, ämnet, tråden eller bilagorna tar tillbaka det, och rummet säger vad som ändrades. När tiden går ut säger rummet när, och att inget skickades.
- Skickades svaret inte öppnar "Granska utkastet igen" det för ett nytt godkännande. Är det oklart om det skickades, titta först i tråden eller tryck på "Be Claude kontrollera". Inget nytt kan skickas innan Claude har kontrollerat det försöket i källan.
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
