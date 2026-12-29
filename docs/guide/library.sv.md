# Bibliotek

[English](library.md)

<!-- description: Bibliotek sparar artiklar, sidor och texter: hur du sparar, väljer vad du läser härnäst, låter Claude hålla wikisidor och minns det du har läst. -->

Bibliotek är rummet för det du vill läsa och minnas: artiklar, webbsidor och texter. Du sparar en källa, läser den när du har tid, och Claude samlar det dina källor säger om ett ämne på en egen sida.

:::note[Inte släppt än]
Biblioteket finns på `main` och ingår inte i någon release än. Den här sidan beskriver det som det är där.
:::

## Slå på biblioteket

Det tar två steg, det första av den som driver servern.

1. Lägg till `library` i `SIDEKICK_ENABLED_ROOMS` på servern och skapa om API:et. Rummet finns sedan under "Mer".
2. Öppna rummet och tryck på "Slå på biblioteket", eller be Claude slå på det.

```bash
docker compose --env-file selfhost.env up -d --force-recreate api
```

Slår du av det igen finns allt du har sparat kvar.

## Spara något att läsa

- **Med Claude.** Klistra in en länk i chatten och säg "Spara den här i mitt bibliotek". Claude läser sidan med sina egna verktyg och sparar den rensade texten med en sammanfattning och ämnen.
- **I rummet.** Tryck på + och klistra in en länk eller en text under "Spara en länk eller text".
- **Från telefonen.** Dela en sida eller en text och välj Sidekick.
- **Från Obsidian.** Låt Web Clipper spara i ditt valv. Se [Öppna biblioteket i Obsidian](../operate/library-vault.sv.md).

Servern hämtar aldrig en adress själv. Det du sparar i rummet eller från telefonen sparas som du gav det och väntar under "Obearbetade" tills Claude har läst det. "Be Claude bearbeta" ber om det.

## Välj vad du ska läsa

Rummet har tre flikar: "Att läsa", "Ämnen" och "Alla".

- Öppna en källa och slå på "Läs härnäst" för att lägga den överst under "Att läsa".
- "Lässtatus" är Oläst, Skummad eller Läst. "Markera som läst" tar också bort källan från "Läs härnäst". Det du har läst finns kvar under "Alla".
- "Sök i biblioteket" hittar en titel, ett ämne eller ett ord i texterna.
- "Ta bort ur biblioteket", i källans meny ⋯, flyttar den till papperskorgen, med "Ångra".

## Wikisidor per ämne

Under "Ämnen" finns en sida per ämne. Claude skriver en sida från källorna som hör till den, och sidan säger det: "Skriven av Claude från dina källor". En sida listar sina källor, länkar till andra sidor och behåller sina tidigare versioner. Där ett ämne inte har någon sida än ber "Be Claude skriva den" om en.

## Minns det du har läst

Öppna en källa och tryck på "Be Claude föreslå kort". Claude föreslår korta kort med fråga och svar ur texten. Under "Vilka vill du minnas?" väljer du dem du vill behålla och trycker på "Skapa N kort".

Korten kommer sedan tillbaka i "Repetition" i [Start](start.sv.md), några om dagen. En parad telefon får högst en påminnelse om dagen, med antalet kort och ingen text.

## Det här ber du hellre Claude om

- Spara en sida: det är Claude som kan läsa den.
- Bearbeta det som väntar under "Obearbetade".
- "Har jag sparat något om…?"
- Skriva eller uppdatera en ämnessida.

## Det bara du gör

Bara du gör ett föreslaget faktum till ett kort, i appen. Claude kan föreslå kort men inte behålla dem åt dig.

## Gränser värda att känna till

- En källa är inte bättre än det som sparades. En lång sida kan kortas till sin huvuddel, och källan säger då "Bara källans huvuddel sparades."
- En länk som sparats utan Claude har ingen text att läsa förrän Claude har bearbetat den.
- En ämnessida skrivs av en modell från dina källor. Jämför med källan när det är viktigt.

## Scopes som rummet behöver

| För att | Scopes |
| --- | --- |
| Läsa källor, sidor och kort | `library:read` |
| Spara och ändra källor och sidor, föreslå kort | `library:write` |
| Repetera kort i Start | `review:read`, `review:write` |
