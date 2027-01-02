# Android-appen

[English](android-app.md)

<!-- description: Android-appen visar rummen ur samma server som Claude. Det här gör appen, det här gör den inte, och så kommer du igång. -->

Android-appen är en andra yta mot samma Sidekick-server, bredvid Claude. Den visar samma poster ur samma databas. Varje release på GitHub Releases har en signerad APK, `sidekick-X.Y.Z.apk`, som du installerar direkt. Du kan också bygga appen själv ur källkoden.

:::note[Före releasen]
Den här sidan beskriver appen som den är på `main`. APK:n för 0.3.0 har ännu inte detta: rummen under Mer, Bibliotek och bilder i delningsarket, att ändra eller ta bort ett foto, Avbrott, räkningen på skärmen "Byta telefon" och knappen Om 15 min på påminnelser.
:::

## Det här gör appen

- **Start:** dagens uppgifter, det som väntar, redo samtal, antal förslag och [dagens tempo](README.sv.md#dagens-tempo), med förslagsinkorgen för förslag från automationer. Att godkänna, avvisa eller ångra ett förslag kräver rättigheten `companion:suggestions:decide`, som varje telefon har (nya parningar får `--preset app`, och en telefon som parades tidigare får den när servern startar).
- **Arbete:** dagens agenda, projekt, uppgifter och steg. Du kan läsa dem, bocka av dem och öppna dem igen, lägga till en uppgift med + och ändra en uppgifts titel, anteckning, datum, plats och prioritet, samt ändra ett projekts titel, status, beskrivning och datum. Claude är fortfarande huvudvägen; formulären är till för när du inte kan prata.
- **Inköp:** listor och varor. Du kan skapa listor, lägga till, ändra, bocka av och ångra.
- **Dagbok:** läs dagar och inlägg, och skriv eller ändra inlägg för hand. Du kan lägga till foton på en dag, ändra ett fotos bildtext och ta bort det med Ångra; att lägga till och ändra behöver nät. Ett foto som inte har laddats upp finns kvar så länge appen är öppen, även om du lämnar Dagbok, och försvinner om appen stängs.
- **Dela till Sidekick:** dela en länk eller en text från en annan app till Sidekick. Ett litet ark visar det du delade och en titel som du kan ändra. Du väljer Uppgift, Dagens dagbok eller, när servern har Biblioteket påslaget, Bibliotek. Inget skrivs förrän du trycker Spara. En delad länk börjar på Bibliotek när det erbjuds. Du kan också dela upp till tio bilder på en gång: de förhandsvisas, görs mindre på telefonen utan plats och andra uppgifter, och läggs i dagens dagbok när du trycker på knappen; det kräver nät. Utan nät väntar sparandet på telefonen och skickas när nätet finns (en biblioteksskrivning och ett dagboksinlägg väntar i en krypterad fil som tas bort när servern har tagit emot dem), och ett sparande som servern nekar ligger kvar synligt med sin titel, så att du kan kopiera, försöka igen eller ta bort det.
- **Mer:** den sista rutan i rumsraden öppnar Kontakter, Kontroll och, när servern har dem påslagna, Kommunikation och Bibliotek. I Kommunikation kan du godkänna ett svar; telefonen ber först om skärmlåset eller ett fingeravtryck, och den skickar aldrig något själv. Ett ärende kan flyttas till papperskorgen, ångras och återställas. I Bibliotek läser du dina källor och wikisidor; dagens repetitionskort finns på Start.
- **Avbrott:** under Inställningar, en räkning av vilka appar och kanaler som skickar notiser och vilka av dem som låter eller vibrerar. Den är av tills du ger åtkomst till notiser, och kräver Android 10 eller nyare. Överst står den källa som är värd att tysta först, med en knapp till Androids egen inställning för den, och du kan skydda en kanal eller en app eller säga att den alltid ska släppas fram. Den kan också samla de notiser du väljer i en sammanfattning två gånger om dagen, medan originalen ligger kvar. Då slår du på, på en egen skärm, att texten i notiser sparas i telefonen i högst 30 dagar; utan det sparas ingen meddelandetext, titel eller avsändare. Allt ligger krypterat i telefonen, och inget av det skickas till din server eller till Claude av sig självt. Under varje samlad notis öppnar **Skapa uppgift** uppgiftsformuläret med en föreslagen titel som du kan ändra. Texten i notisen följer med bara om du slår på det, och du kan ändra den först; uppgiftens anteckning säger att den kommer från en avisering. Inget sparas förrän du trycker på Spara, och utan nät väntar uppgiften i telefonen som andra uppgifter. Notisen ligger kvar, och listan säger att en uppgift har skapats av den. [Läs vad som räknas](../operate/pair-android.sv.md#se-vad-som-avbryter).
- **Papperskorgen:** du kan flytta en uppgift, ett dagboksinlägg eller en vara till papperskorgen och ångra direkt. Under Inställningar ser du vad som ligger där, och du kan återställa det. Där kan du också radera en uppgift för gott, efter bekräftelse, om telefonen har fått den separata rättigheten för det. En uppgift med steg eller länkar tar du bort i Claude först. Dagboksinlägg och varor kan aldrig raderas för gott, varken i appen eller i Claude. Radering för gott kräver nät.
- **Idag-widgeten:** dagens uppgifter på hemskärmen. [Läs om widgeten och påminnelserna](today-widget.sv.md).
- **Påminnelser:** en notis om en uppgift har knapparna Klar, Imorgon och Om 15 min, som också fungerar från en klocka som visar telefonens notiser. Om 15 min visar påminnelsen igen och lämnar uppgiften som den är. [Läs hur knapparna fungerar](today-widget.sv.md#så-kommer-påminnelserna-fram).
- **Inställningar:** status för aviseringar, en testavisering, appens språk, vad rumsraden visar, telefonens anslutning, telefonbyte, valet att koppla från telefonen och licensnyckeln.

## Det här gör appen inte

- Den skapar inte projekt, domäner eller processer. Den raderar dem inte heller, och den raderar inte kontakter eller steg. Det gör du i Claude.
- En telefon som parades tidigare med appens förval får alla rättigheter när servern startar; ingen `grant` behövs. En enhet som parades med en egen, smalare lista behåller den tills du ger mer.
- Den pratar inte med Claude och kör ingen AI själv. En AI-plan som du godkänner i appen körs på servern.
- Den skickar inte svar i Kommunikation. Det gör Claude via sin egen koppling, efter ditt godkännande.
- Den ändrar inte taggar på uppgifter eller dagboksinlägg och har inget taggfilter i dagboken.
- Den har ingen QR-läsare och ber inte om kameran.
- Den säkerhetskopierar inte sin anslutning och flyttar den inte till en ny telefon.

Det finns ingen iOS-app.

## Det här behöver du

- En telefon med Android 7.0 eller senare och en uppdaterad Android System WebView, version 123 eller senare.
- En Sidekick-server som telefonen når över HTTPS på en publik adress.
- Den signerade APK:n från en release, eller en dator där du bygger appen själv.

Jobbpaketet har ingen väg till telefonen.

## Kom igång

1. Ladda ner APK:n från releasen, eller bygg den själv, och installera den på telefonen.
2. Slå på appens anslutning på servern.
3. Skapa en kopplingskod på servern. Koden fungerar en gång och i tio minuter.
4. Öppna appen, ange serverns adress och koden, och tryck på "Koppla".

Alla kommandon står i driftsguiden. [Läs hur du installerar och parar ihop Android-appen](../operate/pair-android.sv.md). [Läs hur du kontrollerar en releases filer](../maintainers/release.sv.md#verifiera-en-release).

## Hitta Inställningar

Inställningar ligger sist i menyn ⋯ i varje rum. Där ser du om aviseringarna fungerar, och där kan du skicka en testavisering. En rad om låsskärmen, att den visar titlar bara om telefonen tillåter känsligt innehåll där, visas bara när aviseringarna är på.

## Byta telefon

1. Para ihop den nya telefonen.
2. Öppna Inställningar på den gamla telefonen och välj "Byta telefon". Du kan också öppna den från telefonens egen rad under Anslutningar.
3. Skärmen räknar vad som finns kvar på telefonen, per slag: ändringar som väntar på att skickas, ändringar som servern inte tog emot, utkast och dagboksfoton som inte skickats och bara finns på telefonen, och ändringar som inte fick något svar. Innehållet visas inte.
4. När det står "Allt är framme" väntar inget längre och servern har svarat. Koppla sedan från den gamla telefonen.

Svarar inte servern, eller går något som sparats på telefonen inte att läsa, står det på skärmen och du får inget kvitto. Är anslutningen återkallad från servern visas kopplingsformuläret, som säger hur många ändringar som inte kom fram. Text i ett formulär som du inte har sparat räknas inte. Du kan koppla från telefonen när som helst, men det som inte har skickats går då förlorat. Frågan säger först hur många ändringar det är, eller att de inte gick att räkna.

## Koppla från en telefon

Välj "Koppla från den här telefonen" i Inställningar. Har du tappat bort telefonen återkallar du den från servern i stället. Då får appen börja om med en ny kopplingskod nästa gång den kontaktar servern.

## Telefonens anslutning

När du parar ihop telefonen får den en egen behörighet som bara gäller där. Den går att återkalla och gäller i 30 dagar om inget annat ställs in. Så länge du använder appen förnyas den av sig själv.

## Språk

Appens språk är en egen inställning och följer inte telefonens språk. Svenska är förval. Du väljer Svenska eller English på kopplingsskärmen eller i Inställningar. [Läs mer om språk](../reference/languages.sv.md).

## Rumsraden

Raden överst visar varje rums ikon, och namnet på rummet du är i efter dess ikon, som i Claude på en telefon. Med stor text, eller på en surfplatta, visar den namnen i stället. Det är Auto, förvalet under Rumsraden i Inställningar. Du kan också välja Text, bara namnen; Båda, en ikon före namnet på rummet du är i och ikoner för de andra; eller Ikoner, bara ikonerna. Valet sparas på telefonen. I Claude är samma val serverinställningen `SIDEKICK_MCP_APP_NAV_ICONS`: `auto` (förval), `off`, `label` eller `only`.

## Licens i appen

Utan licensnyckel visar Idag-widgeten ett litet mynt som påminnelse om gratisversionen. Du anger en nyckel längst ned i Inställningar. [Läs vad nyckeln gör](../explanation/licensing.sv.md).
