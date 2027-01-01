# Epic's own button labels, per language

Read on 2027-01-01 from Epic's public store pages, signed out. Nothing was claimed and no order was opened.

Epic puts its translations in every product page: a script fills `__reactRouterContext.state.loaderData.root.messages` with about 740 texts under fixed names. `?lang=de` on a product page's address picks the language. So the labels in `src/content/epic.js` don't have to be guesses.

All of these are in `src/content/epic.js` since the version after 2.6.0, and `tests/epic-texts.cjs` runs them through it.

The button names below start with `epic.purchase.action.`; the region text is `epic.pdp.content_gate.region.title`.

| Language | `get` | `in_library` | `buy_now` | `add_to_library` | `continue_browsing` |
|---|---|---|---|---|---|
| ar | **اقتناء** | في المكتبة | اشترِ الآن | **أضف إلى المكتبة** | **مواصلة التصفح** |
| de | Holen | In der Bibliothek | Jetzt kaufen | Zur Bibliothek hinzufügen | **Weiterstöbern** |
| en | Get | In Library | Buy Now | Add to Library | Continue Browsing |
| es-ES | Obtener | En la biblioteca | Comprar ahora | Añadir a la biblioteca | **Seguir explorando** |
| es-MX | Obtener | En la biblioteca | **Cómpralo ya** | Agregar a la biblioteca | **Continuar explorando** |
| fr | Obtenir | Dans la bibliothèque | Acheter | Ajouter à la bibliothèque | **Rester dans la boutique** |
| it | Ottieni | Nella libreria | Compra ora | Aggiungi alla libreria | **Continua a esplorare** |
| ja | 入手 | ライブラリに所有 | 今すぐ購入 | ライブラリに追加 | **閲覧を続ける** |
| ko | 받기 | 라이브러리에 있음 | 지금 구매 | 라이브러리에 추가 | **둘러보기** |
| pl | Zdobądź | W bibliotece | Kup teraz | Dodaj do biblioteki | **Kontynuuj przeglądanie** |
| pt-BR | Obter | Na Biblioteca | Compre agora | Adicionar à Biblioteca | **Continuar navegando** |
| ru | Получить | В библиотеке | Купить сейчас | Добавить в библиотеку | **Посмотреть ещё** |
| th | **ดาวน์โหลด** | **ในไลบรารี** | **ซื้อเลยตอนนี้** | **เพิ่มไปยังไลบรารี** | **เรียกดูต่อ** |
| tr | Al | Kütüphanede | **Hemen Kap** | Kütüphaneye Ekle | **Göz atmaya devam et** |
| zh-CN | 获取 | 已在库中 | 立即购买 | 添加到库 | **继续浏览** |
| zh-Hant | 獲取 | 在收藏庫中 | 立即購買 | 新增至收藏庫 | **繼續瀏覽** |

**Bold: not in our lists in 2.6.0.** For es-ES, fr, it, ja, ko, pl, ru, tr, zh-CN and zh-Hant, `in_library` was read from `epic.pdp.bundle.in_library`, because the page stores a repeated text only once.

| Language | Region text | Known in 2.6.0 |
|---|---|---|
| es-ES | Este contenido no se encuentra actualmente disponible en tu plataforma o región. | **no** |
| it | Questo contenuto non è attualmente disponibile sulla tua piattaforma o nella tua regione. | **no** |
| ko | 본 게임의 대한민국 출시 절차를 확인 또는 준비 중입니다. | **no** (it speaks of a release in Korea, not of a region) |
| zh-Hant | 此內容目前並未在你所使用的平台或你所在的地區中開放。 | **no** |
| the other 12 | | yes |

More labels we don't know: the licence agreement's `epic.eula.action.accept` in ja (承諾), pl (Zaakceptuj) and th (ตอบรับ), and the price word `epic.purchase.price.free` in ar (مجانية) and pl (Bezpłatne).

## Needs the base game, and a finished order

Read the same way, later on 2027-01-01: `epic.purchase.action.base_required` and `epic.purchase.post_purchase.free.body`. None but the English thanks were in 2.6.0.

| Language | `base_required` | `post_purchase.free.body` |
|---|---|---|
| en | Requires Base Game | Thanks for your order. |
| ar | يتطلب اللعبة الأساسية | شكرًا لك على طلبك. |
| de | Erfordert das Basisspiel | Vielen Dank für deine Bestellung. |
| es-ES | Se requiere el juego base | Gracias por tu pedido. |
| es-MX | Requiere el juego base | Gracias por tu pedido. |
| fr | Requiert le jeu de base | Merci pour votre commande. |
| it | Richiede il gioco base | Ti ringraziamo per il tuo ordine. |
| ja | ゲーム本編が必要です | ご注文いただきありがとうございます。 |
| ko | 기본 게임 필요 | 주문해 주셔서 감사합니다. |
| pl | Wymagana podstawowa wersja gry | Dziękujemy za zamówienie. |
| pt-BR | É necessário ter o jogo base | Agradecemos seu pedido. |
| ru | Необходима базовая версия игры | Спасибо за заказ. |
| th | ต้องมีตัวเกมหลัก | ขอบคุณสำหรับคำสั่งซื้อ |
| tr | Temel Oyun gerekir | Siparişin için teşekkürler. |
| zh-CN | 需要基础游戏 | 谢谢您的购买。 |
| zh-Hant | 需要主遊戲 | 感謝訂購。 |

`post_purchase.title` ("It's all yours") isn't used outside English: in Polish it is "Gotowe" ("Done"), in Italian "Ecco fatto".

Prices on the same pages: `US$13.99` (th, ko, zh-Hant), `$13,99` (tr), `13,99 USD` (pl), `13,99 $US` (fr), `USD 13.99` (es-MX), `US$ 13,99` (pt-BR), `13,99 $` (de, ru), `$13.99` (ja). Arabic wasn't seen; browsers write it as `19.99 US$` or `١٩٫٩٩ US$`.

## What it means in 2.6.0
- **Arabic and Thai: our script doesn't find "Get"**, so a claim on such a page ends with 'No "Get" button'. Both buttons were seen on the live PAYDAY 3 page. Claim tabs ask for English, but signed-in accounts can get the account's language.
- On the four region pages above, the claim asks the user to answer the page and waits up to 10 minutes, instead of saying "not available in your region".
- A checkout that ends on a message is only noticed in English.

## Not known
- The checkout is a page of its own (`store.epicgames.com/checkout?purchaseToken=…`) with its own table, and can't be read signed out. Its words are probably the same, but that hasn't been checked. That also goes for "I accept" and the "no more free games" text.
- In Thai, "Get" is the word for "Download". It must only count in the product page's buy area, as now.
