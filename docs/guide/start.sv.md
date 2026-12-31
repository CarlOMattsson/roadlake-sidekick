# Start

[English](start.md)

<!-- description: Rummet Start visar det som behöver dig nu: dagens uppgifter, det som är viktigast, samtal som är redo och det dina automationer föreslår. -->

Start är det första rummet. Det samlar det som behöver dig just nu från de andra rummen, så att du kan börja dagen på ett ställe. Det är alltid på. På engelska heter rummet Home.

![Prioriteringskortet i rummet Start, med nivåerna Viktigast, Viktigt och Inte nu.](../images/rooms/priorities-card.png)

*Simulerad värd, påhittade data*

## Det här visar rummet

- **Viktigast nu**: toppen av dina prioriteringar, på en rad.
- **Redo att prata**: samtal som är redo att starta i dag.
- **Idag och försenat**: uppgifterna som ska göras, att bocka av.
- **Väntar på andra**: uppgifter som väntar på någon annan, med hur länge.
- Rader som leder vidare: **Förslag**, **Automationer**, **Repetition** och, när rummet är på, **Kommunikation**.

En del som är tom visas inte. En lugn dag säger rummet "Inget som väntar på dig just nu."

## Bocka av dagens uppgifter

Tryck på ringen framför en uppgift. Kvittot har "Ångra". "Öppna Agenda" leder till rummet Arbete för resten.

## Säg vad som är viktigast

Tryck på raden "Viktigast nu", eller på "Säg vad som är viktigast just nu" när tavlan är tom. Tavlan har tre nivåer: Viktigast, Viktigt och Inte nu, med högst tre rader i varje.

- "Lägg till" lägger till en rad med dina egna ord. Menyn ⋯ på en rad ändrar den, flyttar den och tar bort den.
- "Stämmer fortfarande" säger att tavlan fortfarande gäller, utan att ändra den.
- "Tidigare" listar det du har flyttat eller tagit bort, med "Lägg tillbaka".

Claude läser tavlan för att avgöra vad som kommer först, och nivåerna avgör mellan uppgifter som annars väger lika i agendan.

## Starta ett färdigt samtal

Ett färdigt samtal är en stående prompt, till exempel en morgongenomgång, som dyker upp de dagar du har valt. Be Claude lägga upp ett. På sin dag står det under "Redo att prata" med två knappar: "Starta" och "Inte idag". Där rummet inte kan skicka ett meddelande till Claude ger "Kopiera startfras" dig en fras att klistra in.

## Förslag och automationer

"Förslag" har det dina automationer föreslår, för dig att godkänna eller avböja. "Automationer" listar automationerna och säger vad de har gjort sedan sist. [En daglig rutin med automationer](../operate/daily-routine.sv.md) går igenom båda.

## Repetera det du vill minnas

*Inte släppt än.* "Repetition" visar korten som ska repeteras i dag. Tryck på "Visa svaret" och sedan på "Kunde" eller "Igen". Korten kommer från det du läser i [Biblioteket](library.sv.md) och från dina kontakter. Kortets båda sidor visas bara i appen, aldrig för Claude.

## Nästa steg

*Inte släppt än.* "Nästa steg" visar ett förslag i taget, högst tre i en omgång, hämtade från dina uppgifter och dina ärenden i Kommunikation. Öppna det, eller tryck på "Hoppa över". Ett förslag går bara att läsa: det ändrar ingenting och skickar ingenting.

*Inte släppt än.* Under rubriken kan du välja [dagens tempo](README.sv.md#dagens-tempo): Lugnare, Som vanligt eller Extra energi. Bland uppgifter med samma förfallotid och prioritet väljer "Nästa steg" då hellre dem med mindre eller större tidsuppskattning; valet gäller i dag och ändrar ingen uppgift.

*Inte släppt än.* Med Lugnare visar "Dagens arbetsmängd" hur mycket dagen rymmer och en uppgift i taget som kan flyttas till en dag med mer plats. "Flytta" flyttar den, med Ångra. "Låt ligga kvar" ändrar ingenting. Bara uppgifter där du har svarat Ja på "Kan flyttas" föreslås. Se [dagens tempo](README.sv.md#dagens-tempo).

## Det här ber du hellre Claude om

- Lägga upp eller ändra ett färdigt samtal, och vilka dagar det visas.
- Formulera om flera prioriteringar på en gång, eller koppla en prioritering till ett projekt eller en kontakt.
- "Vad ska jag göra först i dag?"

## Det bara du gör

Att godkänna en automation, och att godkänna flera förslag tillsammans, gör du i appen. Claude kan inte göra det åt dig.

## Scopes som rummet behöver

Varje del av Start behöver det scope som hör till rummet där uppgifterna kommer ifrån.

| För att | Scopes |
| --- | --- |
| Läsa och starta färdiga samtal | `start:read`, `start:write` |
| Se och bocka av dagens uppgifter | `tasks:read`, `tasks:write` |
| Läsa och ändra prioriteringarna | `priorities:read`, `priorities:write` |
| Läsa och besluta om förslag | `automation:read`, `automation:write` |
| Repetera kort | `review:read`, `review:write` |
