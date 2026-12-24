<p align="center">
  <img src="site/assets/kalamos-icon.svg" alt="Kalamos アイコン" width="96" height="96" />
</p>

<h1 align="center">Kalamos</h1>

<p align="center">
  <strong>Write, and it appears. ／ 書いた瞬間に、そのままの姿へ。</strong><br />
  Tauri 2 と CodeMirror 6 で構築した macOS・Windows 向け Typora 風 WYSIWYM ライブプレビュー Markdown エディタ。<br />
  無料・完全オフライン・アカウント不要・テレメトリなし。
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-TW.md">繁體中文</a> ·
  <strong>日本語</strong> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="site/assets/screenshots/hero-live-preview-ja.png" alt="Papyros ライトテーマでの Kalamos ライブプレビュー" width="820" />
</p>

> **Kalamos**（*κάλαμος*、発音：*KA-la-mos*）は、古代ギリシャ語でパピルスに文字を記すための「葦ペン」を意味します。道具は必要になるまで静かに隠れ、ドキュメントは標準的で可搬性の高い GitHub Flavored Markdown（GFM）のままローカルに保存されます。

---

## 主な機能

### ライブプレビュー編集（WYSIWYM）
- **単一ペインのライブプレビュー**（`ED-01`）：見出し、**太字**、*斜体*、~~取り消し線~~、`インラインコード`、リンク、引用、水平線、リストを閉じ記号の入力と同時に描画。カーソルが離れると記号を隠し、戻ると穏やかに再表示します。
- **ソースモード**（`ED-02`）：`Cmd+/` でいつでも生の Markdown 表示へ切り替えられ、カーソル位置も維持されます。
- **CJK・IME に配慮した書き心地**：全角句読点に隣接する強調構文を正しく解釈し、IME 変換中は装飾の再計算を凍結して画面のガタつきを防止。未編集ファイルの保存時は元の CRLF/LF 改行コードと UTF-8 BOM をそのまま保持します。
- **リストとタスクリスト**（`ED-04`）：箇条書き、番号付きリスト、クリックで切り替えられる GFM タスクリスト（`- [ ]` / `- [x]`）に対応。`Tab` / `Shift+Tab` による階層調整、`Enter` / `Backspace` による継続・終了、ショートカットでのリスト種別切り替えが可能です。
- **リンクと見出しブックマーク**（`ED-05`）：外部 URL（`http://`、`https://`、`mailto:`）、相対パスの `.md` リンク、文書内の `#見出し` ジャンプに対応。`Cmd+Shift+C` で見出しブックマーク用リンクをコピーできます。
- **リンクのオートコンプリート**：`[テキスト](` と入力すると、サイドバーで開いているフォルダ（なければ現在のファイルがあるフォルダ）の Markdown ファイルをあいまい検索で絞り込み、相対パスとして挿入します。`](#` ではこの文書の見出しアンカー（見出しブックマークと同じルール）、`other.md#` ではそのファイルの見出しを一覧表示します。操作は `↑` / `↓`、`Enter`、`Tab`、`Esc`。IME の変換中や、コード・数式・Front Matter の中では表示されず、未保存の新規文書ではアンカーのみ表示されます。詳細は [docs/links-and-outline.md](docs/links-and-outline.md)（繁体字中国語）を参照してください。
- **リンク切れの表示**：ライブプレビューで、存在しないファイルへの相対パスのリンク、存在しない見出しアンカー（このファイルの `#見出し`、または他ファイルの `other.md#見出し`）、見つからないローカル画像を、赤い破線の下線（画像は欠落プレースホルダー）で示し、ポインターを重ねると理由が表示されます。外部 URL は確認せず（ネットワークには接続しません）、ソースモードでは表示されません。Kalamos の外でファイルが作成・削除・名前変更されると、表示は自動的に更新されます。詳細は [docs/links-and-outline.md](docs/links-and-outline.md)（繁体字中国語）を参照してください。
- **各種ブロックと自動 `[TOC]`**（`ED-06`、`ED-07`）：引用、水平線、リストやネスト項目にも対応しクリックしてその場で編集できる YAML Front Matter の文書情報カード、ホバープレビューとクリックジャンプに対応した脚注、見出しに連動して自動更新される `[TOC]` 目次を備えています。
- **絵文字オートコンプリート**（`ED-08`）：`:name` の入力で GitHub `gemoji` 候補をオフライン表示（初回入力時に遅延読み込み）。
- **自動ペア補完**（`ED-09`）：半角および全角の括弧・引用符（`() [] {} "" ''` と `「」『』（）【】《》“”‘’`、`Cmd+Opt+P`）に加え、Markdown 記号 `* _ ` ~` とコードフェンス（`Cmd+Opt+Shift+P`）もデフォルトで自動補完します。補完直後に `Cmd+Z` / `Ctrl+Z` を押すと、自動挿入された閉じ記号だけを取り消せます。既存のテキストを修正するときは邪魔になりません（同じ行の前方に閉じていない記号がある場合や、コード・数式・Front Matter・リンク URL・HTML の中では補完しません）。行頭で ```` ``` ```` と入力して Enter を押すと、閉じのフェンスも補われます。Preferences でオフにできます。
- **`/` 挿入メニュー**：空の行の先頭で `/` を入力し、日本語・英語・中国語のキーワードであいまい検索（`/table`、`/code`、`/math`、`/template`、`/snippet` など）すると、見出し、リスト、引用、表、コードブロック、数式ブロック、Mermaid 図、区切り線、脚注、画像、テンプレート、コードスニペットを挿入できます。記法を覚える必要はありません。挿入は `Cmd+Z` / `Ctrl+Z` 1 回で取り消せます。Preferences でオフにできます。

### スマートペースト
- **Web のコンテンツを Markdown に変換して貼り付け**：Web ページ、Google Docs、Microsoft Word、GitHub からコピーしていつもどおり貼り付ける（`Cmd+V` / `Ctrl+V`）と、クリップボードの HTML をクリーンな GFM Markdown に変換します。見出し、太字、斜体、取り消し線、インラインコードとコードブロック（判別できれば言語指定も保持）、リンク（`utm_*` などのトラッキングパラメータは自動で除去）、リモート画像の URL、リストとタスクリスト、引用、テーブルに対応しています。Google Sheets や Excel のテーブルも構造を保ちます。結合セルは空白で補われ、すべての値が元の列に残り、セル内の改行も保持されます。「・」や「-」で改行・段落ごとに並べた箇条書きは Markdown のリストに変換されます。コードブロック、インラインコード、数式、YAML Front Matter、テーブルの中に貼り付けるときや、Kalamos 自身からコピーした Markdown を貼り付けるときは、常にプレーンテキストのまま貼り付けます。貼り付けた内容は `Cmd+Z` / `Ctrl+Z` 1 回でまとめて取り消せます。
- **プレーンテキストとして貼り付け**（`Cmd+Opt+Shift+V` / `Ctrl+Alt+Shift+V`、**Edit > Paste as Plain Text**）：変換せずにクリップボードのテキストをそのまま貼り付けます。スマートペーストを無効にするには、**Preferences → Editor** で **Convert pasted web content to Markdown** のチェックを外します。詳細は [docs/smart-paste.md](docs/smart-paste.md)（繁体字中国語）を参照してください。

### テーブル編集
- **WYSIWYG GFM テーブル**（`BL-01`）：セル内で直接編集でき、`Tab` / `Shift+Tab` / `Enter` で移動、`Cmd+Enter` でテーブル外へ抜けられます。
- **素早い挿入**：`Cmd+Opt+T` で挿入ダイアログ（グリッド選択・行数／列数指定）を開くか、`|a|b|` と入力して `Enter` を押すだけでテーブルに変換できます。
- **フローティングツールバーとコンテキストメニュー**：編集中のテーブル上部に本文を覆わない専用領域でツールバーを表示（スクロール位置を補正してガタつきを防止）。右クリックメニューからも同じ操作を実行できます。
- **構造変更と揃え**：行・列の追加／削除、境界ドラッグによる列幅調整、左揃え・中央揃え・右揃えの切り替え、列の左右移動、テーブル削除に対応。各操作は 1 回の Undo で元に戻せ、全角文字幅（幅 2）を考慮して Markdown ソースの区切り線も自動整形されます。詳細は [docs/tables.md](docs/tables.md) を参照してください。
- **表の列ソート**：表のツールバーまたはコンテキストメニューから、その列を昇順・降順で並べ替えられます。数値・日付・文字列（中国語の画数順や自然順に対応し、「第2章」は「第10章」の前に並びます）に対応。空白セルは常に最後、同じ値の行は元の順序を保ち、`Cmd+Z` / `Ctrl+Z` 1 回で元に戻せます。

<p align="center">
  <img src="site/assets/screenshots/table-editor.png" alt="フローティングツールバー付きの Kalamos テーブル編集画面" width="760" />
</p>

### 数式・ダイアグラム・コードブロック
- **コードブロック**（`BL-02`）：`@codemirror/language-data` により 100 言語以上のシンタックスハイライトに対応。目に優しい低彩度カラーで、`Cmd+Opt+L` により行番号の表示を切り替えられます。
- **コードブロックのツールバー**：カーソルがコードブロックに入るとツールバーが表示され、言語の検索と切り替え、ファイル名の設定（カーソルが外れるとブロックの上に表示）、選択した行のハイライト（行番号のクリックでも可）、行の追加・削除マーク（緑・赤）、ワンクリックコピー（マークを含まないコードがコピーされます）が行えます。記法は Kalamos が書き込み、どの操作も `Cmd+Z` / `Ctrl+Z` 1 回で取り消せます。PDF エクスポートでもファイル名とハイライトは保持されます。
- **ローカルのソースコードを引用**：**Paragraph > Insert Code Snippet…**（または `/snippet`）でフォルダ内のファイルを検索し、プレビュー上で行をドラッグ（または `40-62` のように入力）して選ぶと、その行が挿入され、ファイルと行範囲も記録されます。のちに元のファイルが変わると、ブロックに「Source file changed」と表示され、「Update from source」を押すと更新できます（取り消し可）。ドキュメントが自動で書き換えられることはなく、更新するかどうかはあなたが決めます。読み込むのはローカルのファイルだけで、ネットワークには接続しません。
- **数式**（`BL-03`）：オフラインの MathJax 3 SVG エンジンでインライン `$...$` とディスプレイ `$$...$$` 数式を描画。`ams`、`mhchem`（化学式）、`bbox`、`newcommand` パッケージを内蔵し、ビューポート内のみ遅延描画・編集中ブロック下部のライブプレビュー・AMS 自動番号付け（`Cmd+Opt+N`）に対応します。
- **ダイアグラム**（`BL-04`）：`mermaid`、`flow`（flowchart.js 構文）、`sequence`（js-sequence-diagrams 構文）を現在のテーマ配色に合わせた安全な SVG としてオフライン描画。編集中はデバウンス付きプレビューと行番号付きの構文エラー表示を行います。

<p align="center">
  <img src="site/assets/screenshots/math-diagrams.png" alt="MathJax 数式と Mermaid ダイアグラムの表示" width="760" />
</p>

### 画像とカスタムアップロード
- **インライン画像プレビュー**（`IM-01`）：ローカル画像およびリモート画像を本文内にそのまま表示します。
- **ドラッグ＆ドロップと貼り付け**（`IM-02`）：画像をドロップまたはペーストすると、文書と同じ階層の `assets/` フォルダ（または **Preferences > Images** の**Pasted image folder**で指定したフォルダ）に保存し、エディタですぐにプレビューできる相対パスの Markdown リンクを挿入します。フォルダには文書からの相対パス（例：`_posts/` にある Jekyll の記事なら `../images`）、絶対パス（例：`/path/to/blog/images`）、`~` から始まるパスを指定でき、空欄なら `assets/` に保存します。フォルダを設定している場合、貼り付けやドロップした画像は自動アップロードされません。必要なときに**Upload Images**を手動で実行してください。詳細は [docs/image-upload.md](docs/image-upload.md) を参照してください。
- **サイズ・ズーム指定**（`IM-03`）：`width`、`height`、`style="zoom: ...%"` を指定した HTML `<img>` タグに対応します。
- **画像ルートフォルダ**（`IM-04`）：`Cmd+Opt+R`（解除は `Cmd+Opt+Shift+R`）または YAML Front Matter の `typora-root-url` でルート基準フォルダを設定し、静的サイト向けの `/` 始まりパスを解決できます。
- **カスタム CLI アップローダ**（`IM-05`）：`Cmd+Opt+U`（または `uploadOnInsert` 設定）で PicGo CLI などの外部コマンドを呼び出し、ローカル画像をアップロードして URL へ自動置換します。安全のためアップロードコマンドは `settings.json` からのみ設定可能です。詳細は [docs/image-upload.md](docs/image-upload.md) を参照してください。

### エクスポートとインポート
- **リッチテキスト / HTML としてコピー**（`Cmd+Opt+Shift+C` / `Ctrl+Alt+Shift+C`、**編集 > リッチテキストとしてコピー**）：選択範囲または文書全体（YAML front matter を自動除外）をクリーンなリッチテキスト HTML とプレーン Markdown としてクリップボードへ書き出し、Gmail、Google Docs、Medium、Notion、Facebook にそのまま貼り付けられます。MathJax 数式と Mermaid ダイアグラムは PNG 画像に変換し、ローカル画像はアップローダ設定済みなら自動アップロード、未設定時はサイズ制限付き `data:` URI としてオフライン埋め込みします。詳細は [docs/rich-text-copy.md](docs/rich-text-copy.md) を参照してください。
- **ネイティブ PDF エクスポート**（`EX-01`、`Cmd+Shift+E`）：見出し階層に対応したネスト済み PDF しおり（アウトライン）付きの A4 PDF を生成し、数式やダイアグラムも描画します（macOS では `WKWebView`・`NSPrintOperation`・`PDFKit`、Windows ではヘッドレス Microsoft Edge または Google Chrome を使用）。
- **Pandoc エクスポート**（`EX-02`、`Cmd+Opt+E`）：**DOCX**、**ODT**（OpenOffice / LibreOffice）、**LaTeX**、**MediaWiki**、**EPUB** への書き出しに対応（別途 Pandoc が必要）。`[TOC]` やローカル画像パス、`<img>` サイズ指定も自動変換します。
- **Pandoc インポート**（`EX-03`、`Cmd+Opt+I`）：**DOCX**、**ODT**、**EPUB**、**LaTeX**、**HTML**、**MediaWiki** を `$...$` / `$$...$$` 数式や抽出メディア付きのクリーンな GFM Markdown として取り込めます（`--sandbox` のため Pandoc 2.15 以上が必要）。
- **Finder / エクスプローラーで表示**：PDF や Pandoc 形式へのエクスポート、または文書のインポートが完了すると、ステータスバーのメッセージの横に **Reveal in Finder**（Windows では **Show in File Explorer**）ボタンが表示されます。クリックするかキーボードで操作すると、保存先フォルダを開いてそのファイルを選択します。ボタンは数秒後にメッセージと一緒に消えます。

<p align="center">
  <img src="site/assets/screenshots/copy-rich-text.png" alt="リッチテキストとしてコピーした後、ステータスバーにコピー完了が表示された Kalamos" width="760" />
</p>

### ライティングモード
- **スライド表示**（`F5`）：編集中の Markdown 文書を、未保存の変更も含めてスライド表示します。スライド、図、操作ボタンには、カスタムテーマを含め、エディターと同じ配色が適用されます。空行の後に `---` を入れて区切ります。最上位の水平線がない場合は、`##` 見出しごとに区切ります。`←` / `→` で移動し、`Esc` で編集に戻ります。外部画像は代替テキストで表示します。オフラインで閲覧できるよう、URL や Mermaid のノードメタデータを含む図はソースコードで表示します。詳細は [docs/slides.md](docs/slides.md)（繁体字中国語）を参照してください。
- **Ataraxia フォーカスモード**（`WM-01`、`F8`）：現在の段落・リスト項目・選択範囲以外のブロックを穏やかにフェードアウトします。
- **Stichos タイプライターモード**（`WM-02`、`F9`）：入力中もカーソル行を常に画面の垂直中央に保ちます。

### テーマシステム
- **内蔵テーマ**（`TH-01`）：**Papyros**（温かみのある紙色ライト）、**Melan**（温かみのある墨色ダーク）、**Nyx**（黒に近いダーク）、およびシステム連動（`prefers-color-scheme`、環境設定の「外観」でダーク時のテーマに Melan / Nyx を選択可能）を用意。オープンソース書体（`Source Serif 4`、`Noto Serif TC`、`Inter`、`Noto Sans TC`、`JetBrains Mono`）を同梱しています。
- **カスタム CSS テーマ**：`~/Library/Application Support/io.kalamos.app/themes/`（macOS）または `%APPDATA%\io.kalamos.app\themes\`（Windows）に `.css` ファイルを配置することで、`--k-*` 変数、文字サイズ、両端揃え、見出しの自動連番まで自由にカスタマイズ可能です。テーマメニューまたは `Ctrl+Cmd+T`（Windows は `Ctrl+Alt+Shift+T`）で切り替えられます。詳細は [docs/themes.md](docs/themes.md) を参照してください。

<p align="center">
  <img src="site/assets/screenshots/dark-theme-melan.png" alt="Kalamos Melan ダークテーマ" width="760" />
</p>

### バージョン履歴と外部変更の検出
- **ローカルのバージョン履歴**（**File > Browse Version History…**）：保存のたびに、上書きされる直前のディスク上の内容をローカルに保管します。任意のバージョンと現在の内容を行単位で比較し、現在のタブへ復元できます（復元してもすぐにはディスクへ書き込まれず、`Cmd+Z` / `Ctrl+Z` で元に戻せます）。自動保存では同じファイルにつき 5 分に 1 バージョンまで保管します。既定ではファイルごとに 50 バージョン、合計 200 MB まで。**Preferences → General** でオン／オフ、上限の変更、全履歴の削除ができます。履歴はローカルのアプリデータフォルダ（`history/`）にのみ保存されます。詳細は [docs/version-history.md](docs/version-history.md)（繁体字中国語）を参照してください。
- **外部変更の検出**：開いているすべてのファイルを監視します。未保存の変更がなければ、ほかのアプリによる変更をカーソルとスクロール位置を保ったまま自動で再読み込みします。未保存の変更がある場合は、編集を妨げないバナーで**Keep My Version**（自分のバージョンを残す）か **Load Disk Version**（ディスクのバージョンを読み込む）かを選べます。ファイルが外部で削除・名前変更された場合は**Save As…**（別名で保存）または **Recreate at Original Path**（元の場所に作り直す）を案内します。判断するまで自動保存は一時停止し、保存前には必ずディスクの内容を照合するため、外部の変更を気づかないうちに上書きすることはありません。詳細は [docs/external-changes.md](docs/external-changes.md)（繁体字中国語）を参照してください。

<p align="center">
  <img src="site/assets/screenshots/version-history.png" alt="左にバージョン一覧、右に選択したバージョンと現在の内容の行単位の差分を表示する Kalamos のバージョン履歴ウィンドウ" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/external-change.png" alt="外部変更を検出したときに Kalamos が表示する競合バナー。「自分のバージョンを残す」と「ディスクのバージョンを読み込む」を選べる" width="760" />
</p>

### クイックオープン・タブ・検索・ファイル管理
- **クイックオープンと最近使ったファイル**（`Cmd+P` / `Ctrl+P`）：開いているフォルダ内の Markdown ファイルをあいまい検索し、一致文字をハイライト表示します（ファイル名・先頭・連続一致を優先）。入力欄が空のときはフォルダを問わず最近開いた最大 20 件を表示し、`Enter` でタブ規則に従って開くほか、`Cmd+Enter` / `Ctrl+Enter` で常に新しいタブで開けます。macOS・Windows のネイティブメニューにも「**ファイル > 最近使った項目を開く**」（履歴クリア付き）を備えています。
- **複数ドキュメントのタブ管理**：1 つのウィンドウで複数ファイルを同時に編集可能（`Cmd+T` / `Ctrl+T` 新規タブ、`Cmd+Shift+T` / `Ctrl+Shift+T` 閉じたタブを開き直す、`Cmd+W` / `Ctrl+W` タブを閉じる、`Ctrl+Tab` / `Ctrl+Shift+Tab` タブ切り替え、ドラッグで並び替え）。各タブが Undo 履歴・カーソル・スクロール位置を個別に保持し、ウィンドウ終了前に未保存の変更をまとめて確認します。
- **タブの復元と閉じたタブの再表示**：**Preferences → General** の **On startup** が **Reopen the last folder and tabs**（既定値）のとき、保存済みタブのパス、並び順、アクティブなタブ、カーソルとスクロール位置を記憶し、次回起動時に復元します。アクティブでないタブは切り替えたときに初めて読み込み、見つからないファイルや読み込めないファイルはスキップしてステータスバーでお知らせします。**File > Reopen Closed Tab**（`Cmd+Shift+T` / `Ctrl+Shift+T`）では、最近閉じた保存済みタブを最大 20 個まで、最後に閉じたものから順に、元のタブ位置・カーソル・スクロール位置ごと開き直せます。
- **ウィンドウのサイズと位置を記憶**：メインウィンドウのサイズ、位置、最大化／フルスクリーンの状態を次回起動時に復元します。前回表示していた外部ディスプレイが外されている場合は、メインディスプレイの中央に表示します。
- **検索・置換とフォルダ内検索**：現在の文書内での検索（`Cmd+F` / `Ctrl+F`）・検索と置換（`Cmd+Opt+F` / `Ctrl+Alt+F`）に加え、サイドバーからフォルダ内の全 Markdown ファイルを横断検索できます（`Cmd+Shift+F` / `Ctrl+Shift+F`）。
- **ネイティブメニューバーと環境設定**：macOS・Windows 双方でネイティブメニューバーを提供。`Cmd+,` / `Ctrl+,` で環境設定ウィンドウを開き、一般・エディタ・外観・画像の設定を変更できます。
- **インターフェースの言語**：初回起動時や未設定時はシステム言語に従います（OS 言語が `zh` で始まる場合は繁体字中国語、それ以外は英語）。いつでも **Preferences → General → Interface language**（**偏好設定 → 一般 → 介面語言**）で繁体字中国語と英語を切り替えられます。**Restart Now** を選ぶと再起動後にアプリとネイティブメニューに反映され、**Later** を選ぶと次回の起動時に反映されます。
- **自動アップデート**：起動後にバックグラウンドで署名付きアップデートを確認し（**Preferences → General** で切り替え可能）、**Kalamos > Check for Updates…**（macOS）または **Help > Check for Updates…**（Windows）から手動確認も行えます。ダウンロード・インストール前に必ず確認ダイアログを表示し、署名を検証したうえで未保存ドキュメントを確認してから再起動します。*（`0.7.0` 以前のバージョンは GitHub Releases から一度手動アップデートする必要があります。macOS 版は ad-hoc 署名のため、更新後に Gatekeeper の再許可を求められた場合は **Kalamos.app** を右クリック →「開く」または `xattr -cr /Applications/Kalamos.app` を実行してください。）*
- **画面ズーム**：`Ctrl` キーを押しながらマウスホイールを回すだけで画面を拡大・縮小でき（macOS・Windows 共通）、**表示 > 拡大 / 縮小 / 実際のサイズ**（`Cmd+Shift+=` / `-` / `0` または `Ctrl+Shift+=` / `-` / `0`）と倍率を共有します。
- **サイドバー**（`NV-01`、`NV-02`）：`Cmd+Shift+L` / `Ctrl+Shift+L` で表示切り替え、`Cmd+Shift+O` / `Ctrl+Shift+O` でフォルダを開けます。**ファイルツリー**、**ファイル一覧**（抜粋付き）、**アウトライン**（`Cmd+Shift+1` / `Ctrl+Shift+1`）、**フォルダ検索**を切り替え可能。新規作成・リネーム・ゴミ箱移動および外部変更の自動監視（iCloud Drive / Dropbox フォルダ対応）を備えています。
- **リネーム時にほかのノートのリンクを更新**：サイドバーでノート・画像・フォルダの名前を変更すると、ほかのノートで影響を受けるリンクを「旧 → 新」の一覧で表示し、確認してから更新します。開いているタブは取り消せる編集として更新し、外部で変更されたファイルはスキップして報告するので、上書きされることはありません。
- **テンプレートから新規作成**：**File > New from Template…** で、テンプレートフォルダ内の `.md` テンプレートから文書を作成します（既定はアプリデータ内の `templates/`。初回利用時に自動作成され、サンプルのテンプレートが入ります。環境設定で変更したりフォルダを開いたりできます）。`{{title}}`、`{{slug}}`、`{{date}}`、`{{datetime}}`、`{{year}}`、`{{month}}`、`{{day}}` の変数が使え、front matter に `kalamos-filename: "{{date}}-{{slug}}.md"` と書くとファイル名を指定できます（この行は作成後の文書から取り除かれます）。指定しない場合は無題のタブとして開きます。同名のファイルは決して上書きせず、`-2` を付けた名前を提案します。詳細は [docs/templates.md](docs/templates.md)（繁体字中国語）を参照してください。
- **ドラッグで章を並べ替え**：サイドバーのアウトラインで見出しをドラッグすると、サブセクションと本文を含む章全体が一緒に移動し、挿入位置が線で表示されます。自分のサブセクションの中にはドロップできず、見出しレベルは変わらず、`Cmd+Z` を 1 回押すと元に戻せます。アウトラインの項目にフォーカスしているときは、`Opt+↑` / `Opt+↓`（Windows は `Alt+↑` / `Alt+↓`）で同じレベルの章と入れ替えられます。詳細は [docs/links-and-outline.md](docs/links-and-outline.md)（繁体字中国語）を参照してください。
- **文字数・単語数カウント**（`NV-03`）：ステータスバーに読者視点の単語数（CJK 文字 + 英単語）、書記素文字数、行数、推定読了時間をリアルタイム表示。範囲選択中は選択部分の統計に切り替わります。
- **安全な保存とクラッシュリカバリ**：一時ファイル経由の原子的リネーム保存（保存前にディスクの内容を照合し、外部の変更を上書きしない。ファイルを置き換える直前にもう一度確認するため、他のプログラムが書き込んだばかりの変更も上書きしません）、保存済みファイルの 1 秒デバウンス自動保存、無題ドラフトの 5 秒間隔リカバリスナップショットと次回起動時のワンクリック復元バナーを実装しています。リカバリファイルの復元時、ファイルが外部で変更されていれば、上書きせずにまず競合バナーを表示します。
- **キーボードショートカット一覧**（macOS `⌥⌘/`、Windows `Ctrl+Alt+/`、**Help > Keyboard Shortcuts…**）：すべてのショートカットをカテゴリ別に一覧でき、機能名やキーで検索できます。キー表記は使用中のプラットフォームに合わせて表示されます。
- **ウェルカム文書**：新規インストール後の初回起動時に、Kalamos の機能を紹介するウェルカム文書を無題のタブで開きます（ディスクには保存されません。繁体字中国語と英語に対応）。**Help > Welcome Document** からいつでも開き直せます。
- **起動の高速化**：数式（MathJax）、ダイアグラム（Mermaid など）、エクスポート関連のモジュールを初めて使うときに読み込むよう変更し、起動時に読み込むメインバンドルを約 970 kB から約 390 kB に削減しました。

<p align="center">
  <img src="site/assets/screenshots/quick-open.png" alt="あいまい検索ハイライトと最近使ったファイルのバッジを表示する Kalamos の Cmd+P クイックオープン" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/shortcuts.png" alt="カテゴリ別のショートカット一覧と検索欄を備えた Kalamos のキーボードショートカット一覧" width="760" />
</p>

---

## キーボードショートカット

| カテゴリ | 操作 | macOS | Windows |
| --- | --- | --- | --- |
| **ファイル・タブ** | 新規ドキュメント | `Cmd+N` | `Ctrl+N` |
| | 新規タブ | `Cmd+T` | `Ctrl+T` |
| | 閉じたタブを開き直す | `Cmd+Shift+T` | `Ctrl+Shift+T` |
| | ファイルを開く | `Cmd+O` | `Ctrl+O` |
| | クイックオープン（あいまい検索・最近使った項目） | `Cmd+P` | `Ctrl+P` |
| | フォルダを開く | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| | 保存 / 名前を付けて保存 | `Cmd+S` / `Cmd+Shift+S` | `Ctrl+S` / `Ctrl+Shift+S` |
| | タブを閉じる | `Cmd+W` | `Ctrl+W` |
| | 次 / 前のタブへ移動 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| | 環境設定 | `Cmd+,` | `Ctrl+,` |
| **検索** | 文書内を検索 | `Cmd+F` | `Ctrl+F` |
| | 検索と置換 | `Cmd+Opt+F` | `Ctrl+Alt+F` |
| | 次 / 前を検索 | `Cmd+G` / `Cmd+Shift+G` | `Ctrl+G` / `Ctrl+Shift+G` |
| | フォルダ内を検索 | `Cmd+Shift+F` | `Ctrl+Shift+F` |
| **表示・モード** | ソースモード切り替え | `Cmd+/` | `Ctrl+/` |
| | サイドバー切り替え | `Cmd+Shift+L` | `Ctrl+Shift+L` |
| | アウトライン切り替え | `Cmd+Shift+1` | `Ctrl+Shift+1` |
| | アウトライン：章を移動（アウトラインにフォーカス時） | `Opt+↑` / `Opt+↓` | `Alt+↑` / `Alt+↓` |
| | テーマを順番に切り替え | `Ctrl+Cmd+T` | `Ctrl+Alt+Shift+T` |
| | スライド表示 | `F5` | `F5` |
| | Ataraxia フォーカスモード | `F8` | `F8` |
| | Stichos タイプライターモード | `F9` | `F9` |
| | 拡大 / 縮小 / 実際のサイズ | `Cmd+Shift+=` / `-` / `0` | `Ctrl+Shift+=` / `-` / `0` |
| | マウスホイールで拡大・縮小 | `Ctrl` + ホイール | `Ctrl` + ホイール |
| **編集** | プレーンテキストとして貼り付け | `Cmd+Opt+Shift+V` | `Ctrl+Alt+Shift+V` |
| **書式・リスト** | 見出し 1–6 / 本文段落 | `Cmd+1`–`6` / `Cmd+0` | `Ctrl+1`–`6` / `Ctrl+0` |
| | 太字 / 斜体 / 取り消し線 | `Cmd+B` / `Cmd+I` / `Cmd+Shift+D` | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+D` |
| | インラインコード | `Cmd+Shift+`` ` `` | `Ctrl+Shift+`` ` `` |
| | リンクの挿入・解除 | `Cmd+K` | `Ctrl+K` |
| | 番号付き / 箇条書き / タスクリスト | `Cmd+Shift+[` / `Cmd+Shift+]` / `Cmd+Shift+X` | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Shift+X` |
| | リストのインデント / インデント解除 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | 見出しブックマークリンクをコピー | `Cmd+Shift+C` | `Ctrl+Shift+C` |
| **ブロック・入力** | コードブロック / 数式ブロック / 引用 | `Cmd+Opt+C` / `B` / `Q` | `Ctrl+Alt+C` / `B` / `Q` |
| | コード行番号の表示切り替え | `Cmd+Opt+L` | `Ctrl+Alt+L` |
| | 数式の自動番号付け切り替え | `Cmd+Opt+N` | `Ctrl+Alt+N` |
| | 括弧 / Markdown 記号の自動ペア切り替え | `Cmd+Opt+P` / `Cmd+Opt+Shift+P` | `Ctrl+Alt+P` / `Ctrl+Alt+Shift+P` |
| **テーブル** | テーブル挿入ダイアログ | `Cmd+Opt+T` | `Ctrl+Alt+T` |
| | 次 / 前のセルへ移動 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | テーブルを抜ける | `Cmd+Enter` | `Ctrl+Enter` |
| | 上 / 下に行を挿入 | `Cmd+Opt+↑` / `Cmd+Opt+↓` | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| | 左 / 右に列を挿入 | `Cmd+Opt+←` / `Cmd+Opt+→` | `Ctrl+Alt+←` / `Ctrl+Alt+→` |
| | 行 / 列を削除 | `Cmd+Shift+Backspace` / `Cmd+Opt+Backspace` | `Ctrl+Shift+Backspace` / `Ctrl+Alt+Backspace` |
| | 列を左揃え / 中央揃え / 右揃え | `Cmd+Opt+Shift+←` / `↑` / `→` | `Ctrl+Alt+Shift+←` / `↑` / `→` |
| **画像** | 画像ルートフォルダを設定 / 解除 | `Cmd+Opt+R` / `Cmd+Opt+Shift+R` | `Ctrl+Alt+R` / `Ctrl+Alt+Shift+R` |
| | ローカル画像をアップロード | `Cmd+Opt+U` | `Ctrl+Alt+U` |
| **入出力** | リッチテキスト / HTML としてコピー | `Cmd+Opt+Shift+C` | `Ctrl+Alt+Shift+C` |
| | PDF エクスポート（しおり付き） | `Cmd+Shift+E` | `Ctrl+Shift+E` |
| | Pandoc エクスポート（DOCX/ODT/LaTeX/Wiki/EPUB） | `Cmd+Opt+E` | `Ctrl+Alt+E` |
| | Pandoc インポート | `Cmd+Opt+I` | `Ctrl+Alt+I` |
| **ヘルプ** | キーボードショートカット一覧 | `Cmd+Opt+/` | `Ctrl+Alt+/` |

> **すべてのショートカット**：アプリ内で `Cmd+Opt+/`（Windows は `Ctrl+Alt+/`）を押すか、**Help > Keyboard Shortcuts…** を選ぶと、カテゴリ別に一覧・検索できます。

> **クイックオープンパネル内の操作**：`↑` / `↓`（macOS では `Ctrl+N` / `Ctrl+P` も可）で選択移動、`Enter` で開く、`Cmd+Enter` / `Ctrl+Enter` で必ず新規タブで開く、`Esc` で閉じて元の編集位置へ戻ります。

> **macOS でのホイール拡大・縮小に関する注意**：macOS の **アクセシビリティ → ズーム → 修飾キーとスクロールジェスチャを使ってズーム**（デフォルトの修飾キーは `Control`）が有効な場合、`Ctrl` + ホイールはシステムに先取りされます。

---

## 動作環境

- **macOS**：Apple Silicon（`aarch64`、M1 / M2 / M3 / M4）または Intel（`x64`）。
- **Windows（実験的）**：**Windows 10 / 11（x64）** および **Microsoft Edge WebView2 ランタイム**（Windows 11 には標準搭載。Windows 10 で未導入の場合も、`.exe` / `.msi` インストーラ同梱のブートストラッパーが自動でダウンロード・導入します）。しおり付き A4 PDF エクスポートには **Microsoft Edge**（またはフォールバックとして Google Chrome）を使用します。
- **任意**：DOCX / ODT / LaTeX / MediaWiki / EPUB の入出力には **Pandoc** が必要です（インポートは 2.15 以上）。

## インストール

### macOS（Apple Silicon / Intel）

1. [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest) からお使いの Mac に対応する `.dmg` をダウンロードします：
   - **Apple Silicon（M1 / M2 / M3 / M4）**：`Kalamos_<バージョン>_aarch64.dmg`
   - **Intel Mac**：`Kalamos_<バージョン>_x64.dmg`
   - *（任意）* `SHA256SUMS.txt` で SHA-256 チェックサムを検証できます。
2. `.dmg` を開き、**Kalamos.app** を `/Applications` へドラッグします。
3. **未公証ビルドの起動方法**：現在、リリースビルドは ad-hoc 署名のみで Apple 公証（Notarization）未取得のため、初回起動時に macOS Gatekeeper にブロックされる場合があります。次のいずれかで起動してください：
   - **方法 A（Finder）**：**Kalamos.app** を右クリック（または Control+クリック）→「**開く**」→ 確認ダイアログで「**開く**」を選択（または **システム設定 → プライバシーとセキュリティ** で「**このまま開く**」をクリック）。
   - **方法 B（ターミナル）**：隔離属性を解除します：
     ```bash
     xattr -cr /Applications/Kalamos.app
     ```
4. **.md の既定アプリにする**：Finder で任意の `.md` ファイルを選択 →「**情報を見る**」（⌘I）→「**このアプリケーションで開く**」で **Kalamos** を選び →「**すべてを変更…**」。以後、`.md` のダブルクリック、Dock アイコンへのドロップ、`open -a Kalamos ファイル.md` で Kalamos が開きます。

### Windows（x64・実験的）

> **実験的・未署名**：Windows 版は現在**実験的**かつ**未署名**です（コード署名証明書は未適用）。インストーラの実行時に Windows Defender SmartScreen の警告が表示された場合は、「**詳細情報**」→「**実行**」をクリックしてください。

1. [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest) から Windows 用インストーラをダウンロードします：
   - **NSIS インストーラ（推奨・管理者権限不要）**：`Kalamos_<バージョン>_x64-setup.exe`
   - **MSI インストーラ**：`Kalamos_<バージョン>_x64_en-US.msi`
   - *（任意）* `SHA256SUMS.txt` で SHA-256 チェックサムを検証できます。
2. インストーラを実行します。Windows Defender SmartScreen の警告が出た場合は、「**詳細情報**」→「**実行**」をクリックします。
3. **WebView2 と PDF エクスポート**：Windows 11 には **WebView2** と **Microsoft Edge** が標準搭載されています。一部の Windows 10 環境（LTSC や旧ビルドなど）で WebView2 が未導入の場合、`.exe` / `.msi` インストーラ内蔵のブートストラッパーが自動導入します。しおり付き A4 PDF エクスポートには Microsoft Edge（または Google Chrome）を使用します。
4. **ファイル関連付け**：インストーラは `.md`、`.markdown`、`.mdown`、`.mkd`、`.mkdn`、`.mdwn`、`.mdtxt` の関連付けを自動登録します。エクスプローラーでのダブルクリックや「Kalamos で開く」から直接開けます。
5. **設定とカスタムテーマ**：`%APPDATA%\io.kalamos.app\`（`settings.json` および `themes\*.css`）に保存されます。

---

## ソースからのビルド

### 必要環境
- **macOS**（Xcode Command Line Tools：`xcode-select --install`）または **Windows 10/11（x64）**（Visual Studio 2022 C++ Build Tools と WebView2）
- **Node.js** 22 以上および npm
- **Rust** stable ツールチェーン（`rustup`）
- **Pandoc** *（任意）* — DOCX / ODT / LaTeX / MediaWiki / EPUB のエクスポート・インポート利用時のみ必要（インポートには 2.15 以上が必要）：
  ```bash
  # macOS
  brew install pandoc
  # Windows
  winget install JohnMacFarlane.Pandoc
  ```

### ビルド手順
```bash
npm ci
npm run tauri build
```

ビルドされたインストーラは `src-tauri/target/release/bundle/` に生成されます（macOS は `.app` / `.dmg`、Windows は `msi/*.msi` および `nsis/*-setup.exe`、単体実行ファイルは `src-tauri/target/release/kalamos.exe`）。

---

## 開発・テストコマンド

```bash
# フロントエンド Vite 開発サーバ起動（ポート 1420、ブラウザでは IPC モックで動作）
npm run dev

# Tauri デスクトップアプリを開発モードで起動
npm run tauri dev

# TypeScript 型チェックとフロントエンドビルド
npm run build

# フロントエンド単体テスト（Vitest）
npm test

# E2E テスト（Playwright、IPC モック環境）
npm run test:e2e

# Rust バックエンドテストと Clippy チェック
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# 10,000 行ドキュメントのパフォーマンスベンチマーク
npm run bench
```

---

## 既知の制限事項

- **プラットフォーム対応（macOS および実験的 Windows）**：macOS は `WKWebView`・`NSPrintOperation`・`PDFKit` でしおり付き PDF を生成し、Windows はヘッドレス Microsoft Edge（または Google Chrome）で A4 組版と `<h1>`–`<h6>` からの PDF アウトラインしおり生成を行います。
- **環境設定と画像アップローダ設定**：一般・エディタ・外観・画像設定は環境設定ウィンドウ（`Cmd+,` / `Ctrl+,`）から変更でき、`~/Library/Application Support/io.kalamos.app/settings.json`（Windows は `%APPDATA%\io.kalamos.app\settings.json`）に保存されます。安全のため CLI アップローダ設定（`uploadCommand`、`uploadArgs`）は `settings.json` を直接編集してください。
- **Pandoc は外部ツール**：多形式エクスポート（`EX-02`）とインポート（`EX-03`）には別途 Pandoc のインストールが必要です（サンドボックス実行を伴うインポートは 2.15 以上）。
- **未公証・未署名ビルド**：配布 `.dmg` は Apple 公証未取得のため初回起動時に右クリック →「開く」で許可が必要です。Windows 版は実験的・未署名のため SmartScreen 警告が表示されます（「詳細情報」→「実行」）。
- **iPic プリセット未内蔵**：macOS 向け iPic の組み込みプリセットはありませんが、標準出力に URL を返す CLI ツールであれば `uploadCommand` に指定できます。
- **設計上の対象外**：アカウント制、独自クラウド同期（iCloud / Dropbox フォルダを利用）、リアルタイム共同編集、プラグインマーケット、内蔵 AI アシスタントは提供しません。

---

## ドキュメント

- 製品要件定義書：[docs/PRD.md](docs/PRD.md)
- テーブルガイド：[docs/tables.md](docs/tables.md)
- コードブロックとスニペットガイド：[docs/code-blocks.md](docs/code-blocks.md)
- `/` 挿入メニューガイド：[docs/slash-menu.md](docs/slash-menu.md)
- リッチテキストコピーガイド：[docs/rich-text-copy.md](docs/rich-text-copy.md)
- スマートペーストガイド：[docs/smart-paste.md](docs/smart-paste.md)
- リンクとアウトラインのガイド：[docs/links-and-outline.md](docs/links-and-outline.md)
- テンプレートのガイド：[docs/templates.md](docs/templates.md)
- スライド表示のガイド：[docs/slides.md](docs/slides.md)
- ローカルのバージョン履歴ガイド：[docs/version-history.md](docs/version-history.md)
- 外部変更の検出ガイド：[docs/external-changes.md](docs/external-changes.md)
- カスタム CSS テーマガイド：[docs/themes.md](docs/themes.md)
- 画像アップロード設定ガイド：[docs/image-upload.md](docs/image-upload.md)

---

## 開発を支援する

Kalamos は無料でオープンソースのソフトウェアです。気に入っていただけたら、コーヒーを一杯贈って応援していただけると、これからも無料の製品を作り続ける励みになります。

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/evanlin)

---

## ライセンス

[MIT ライセンス](LICENSE) で公開しています。
