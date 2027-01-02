# Arbete

[English](work.md)

<!-- description: Rummet Arbete visar agenda, statustavla och projekt. Så skapar du uppgifter, bockar av, byter datum och delar upp i steg. -->

Arbete är rummet för uppgifter och projekt. Det har tre flikar: Agenda, Status och Projekt.

![Rummet Arbete med statustavlan i mörkt läge och en grupp med påhittade uppgifter att göra.](../images/rooms/work-status-board-dark.png)

*Simulerad värd, påhittade data*

## Det här visar rummet

- **Agenda** visar uppgifter med datum: försenade, idag, kommande och senare.
- **Status** visar uppgifterna grupperade efter läge: Att göra, Pågår, Blockerad och Klar.
- **Projekt** visar dina projekt och uppgifterna i dem.

## Skapa en uppgift

1. Tryck på + uppe till höger.
2. Skriv uppgiften.
3. Tryck på Retur. Fältet är kvar, så du kan skriva nästa direkt.

## Bocka av en uppgift

Tryck på ringen framför uppgiften. Raden ligger kvar en kort stund med knappen "Ångra", ifall du tryckte fel.

## Byt status eller datum

1. Håll inne en uppgift i listan. På dator högerklickar du eller trycker Shift+F10.
2. Välj ny status, eller ett datum: idag, imorgon, nästa vecka eller en dag du väljer.

Du kan också öppna uppgiften och trycka på datumet eller statusen under titeln.

## Flytta försenade uppgifter till imorgon

När agendan har försenade uppgifter finns raden "Flytta alla N till imorgon", eller "Flytta 1 försenad till imorgon" när det är en, efter den sista försenade uppgiften. Tryck på den så flyttas uppgifterna till imorgon direkt, utan fråga. En rad "N uppgifter flyttades till imorgon." med "Ångra" ligger kvar en kort stund, så att du kan lägga tillbaka dem på sina gamla datum.

## Granska vad Claude föreslår för många uppgifter

Säg "Gå igenom mina öppna uppgifter och föreslå vilka som kan avslutas" till Claude. Claude letar efter vad som har hänt med varje uppgift och föreslår vad du ska göra med den. Ingen uppgift ändras förrän du bestämmer.

Så länge något är kvar att avgöra står raden "Granska Claudes förslag (N)" över agendan. Granskningen har ett kapitel per skäl, och "Kontrollera själv" kommer först: öppna de raderna och läs dem innan du bestämmer.

- Varje rad har uppgiftens titel, vad Claude föreslår och varför. Öppna den för resonemanget, källorna och din egen text.
- Godkänn, avslå, eller tryck på "Ändra" för att välja något annat: klar, stryk (den behövs inte), släpp (du väljer bort den), slå ihop, behåll, väntar eller en annan dag. Stryk och släpp arkiverar båda uppgiften. Avslår du lämnas uppgiften som den är.
- En sammanslagning arkiverar bara dubbletten. Dess beskrivning och steg flyttas inte.
- "Ångra" på en avgjord rad lägger tillbaka uppgiften som den var, om du inte har ändrat den sedan dess.

På en dator kan du godkänna många på en gång. När ett kapitel har uppgifter som är tillräckligt säkra står "Godkänn de N" överst, för högst 25 uppgifter, med vad som skulle hända med dem. Knappen finns aldrig i "Kontrollera själv", och aldrig på en telefon eller surfplatta.

1. Tryck på "Godkänn de N". Du ser hur många som blir klara, arkiveras, släpps eller slås ihop, tre exempel i sin helhet och varje uppgift med namn. De uppgifter som inte är med nämns också, med skälet. Tryck på en uppgift som ser fel ut för att bestämma den för sig.
2. Tryck på "Gå vidare". En egen fråga säger en gång till vad som händer.
3. Tryck på "Ja, godkänn N". Alla godkänns, eller ingen: har en uppgift ändrats under tiden ändras inget, och du ser vilken det är och varför.

"Ångra alla N" överst i kapitlet tar tillbaka hela gruppen. En enskild uppgift i en grupp går inte att ångra för sig. Uppgifter du har ändrat sedan dess nämns med namn, och du väljer om de andra ska ångras.

Med tangentbord: J och K eller piltangenterna går mellan raderna, mellanslag öppnar en rad, O öppnar raden och sedan dess källa, A godkänner, R avslår, E visar valen för en ändring och 1 till 7 väljer ett av dem, U ångrar, och [ och ] eller vänster- och högerpil byter kapitel. ? visar alla. En tangent som trycks just när en rad kommer fram avgör inget, så ett dubbeltryck godkänner aldrig en rad du inte har sett. Ingen enskild tangent godkänner eller ångrar en grupp.

## Dela upp en uppgift i steg

1. Öppna uppgiften.
2. Tryck på "+ Lägg till steg".
3. Skriv steget och tryck på Retur.

Steg bockar du av i uppgiften, ett i taget. Tryck och håll på ett steg (på en dator högerklickar du eller trycker Skift+F10) för att flytta det upp eller ned eller arkivera det.

## Åtgärder på ett steg

Ett steg kan ha åtgärder, mindre saker att göra inom steget. Ett steg som har åtgärder visar hur många under sin titel, till exempel "2 åtgärder", och när någon är klar "1 av 2 åtgärder klara". Tryck på den raden för att visa eller dölja åtgärderna.

- Bocka i rutan framför en åtgärd för att markera den som klar, och bocka ur den för att öppna den igen. Raden står kvar en kort stund med "Ångra".
- Under titeln visar en åtgärd sin förfallodag, röd när den har passerat, och sin anteckning.
- Tryck och håll på en åtgärd (på en dator högerklickar du eller trycker Skift+F10) för att flytta den upp eller ned eller arkivera den.

Åtgärder lägger du till, och sätter deras förfallodag och anteckning, genom att be Claude.

## Taggar och taggfilter

Uppgifter och projekt kan ha taggar. Brickor visas på raderna, och under titeln på en öppen uppgift eller ett öppet projekt trycker du på "Lägg till tagg", eller "Ändra taggar" om det redan har några, för att ändra dem på plats. Skriv en tagg och tryck på Retur, eller tryck på någon av "Dina taggar" för att återanvända en.

När någon uppgift eller något projekt har en tagg visar Agenda och Status raden "Filtrera på tagg". Tryck på en eller flera taggar, högst fem åt gången, för att begränsa listan till det som har alla. "Rensa (N)", där N är antalet valda taggar, tar dig tillbaka.

## Sparade vyer

I fullskärmsläget av Arbete är "Sparade vyer" första valet i menyn ⋯ ("Fler val") sist i flikraden. "Spara nuvarande vy" sparar de filter som listan visar just nu, också de taggar du valt, under ett namn på högst 120 tecken. En vy kan du senare öppna, byta namn på och arkivera, och de arkiverade visas igen med "Visa arkiverade". Ett enskilt projekts bräde kan inte sparas som vy.

## Ändra en uppgift, dess plats eller hur den upprepas

Öppna uppgiften och välj ⋯ och sedan "Redigera" för att ändra titel, beskrivning, prioritet och datum. *Inte släppt än:* där säger du också om uppgiften "Kan flyttas" till en annan dag; det används bara en dag med [lugnare tempo](README.sv.md#dagens-tempo). Du kan också trycka på titeln. Under titeln flyttar chippet "Plats" uppgiften till ett projekt, en process eller en domän, och upprepningschippet låter den upprepas varje dag, vecka, månad eller år.

*Inte släppt än:* en domän har ingen egen sida. Välj ⋯ bredvid dess namn under "Projekt" och sedan "Redigera" för att ändra namnet, eller "Gör till prioritering" för att lägga den bland [dina prioriteringar](start.sv.md).

## Koppla en kontakt till en uppgift

Öppna uppgiften och tryck på "+ Koppla kontakt". Kopplingen syns sedan både i uppgiften och hos kontakten.

## Låt AI göra några av stegen

Vissa steg i en uppgift kan göras av AI: ett första utkast, research, en sammanfattning. Märk uppgiften "Möjlig med AI" i menyn ⋯, be Claude planera den och tryck på "Godkänn planen" i rummet. Din egen Claude Code eller din server kör sedan AI-stegen, och varje resultat väntar på att du granskar det. Ett AI-steg skriver bara text i Sidekick; att skicka, köpa och radera gör du själv. [Kör AI-steg](../operate/ai-steps.sv.md) beskriver hur du sätter upp det och vad det kostar.

## Det här ber du hellre Claude om

- Skapa flera uppgifter på en gång, till exempel från en lista eller ett foto av en whiteboard.
- Lägga upp projekt, domäner och processer.
- Upprepa på vissa veckodagar eller med andra intervall.
- Sätta taggar och tidsuppskattningar.
- Lägga till åtgärder på ett steg, med förfallodag eller anteckning.
- Flytta många uppgifter till ett visst datum.
- Hitta en uppgift när du bara minns ungefär vad den handlade om.

## Scopes som rummet behöver

En scope är en behörighet som servern kontrollerar vid varje anrop.

| För att | Scopes |
| --- | --- |
| Läsa | `tasks:read`, `projects:read` |
| Ändra uppgifter och steg | `tasks:write` |
| Ändra projekt och domäner | `projects:write` |

Alla verktyg och deras scopes står i [MCP-verktygsreferensen](../reference/mcp/index.md), som är på engelska.
