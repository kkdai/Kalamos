<p align="center">
  <img src="site/assets/kalamos-icon.svg" alt="Kalamos 아이콘" width="96" height="96" />
</p>

<h1 align="center">Kalamos</h1>

<p align="center">
  <strong>Write, and it appears. ／ 쓰는 순간, 그대로 문서가 됩니다.</strong><br />
  Tauri 2와 CodeMirror 6으로 만든 macOS 및 Windows용 Typora 스타일 WYSIWYM 실시간 미리보기 Markdown 에디터.<br />
  무료, 완전 오프라인, 계정 불필요, 텔레메트리 없음.
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-TW.md">繁體中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>한국어</strong>
</p>

<p align="center">
  <img src="site/assets/screenshots/hero-live-preview-ko.png" alt="Papyros 라이트 테마에서 실행 중인 Kalamos 실시간 미리보기" width="820" />
</p>

> **Kalamos**(*κάλαμος*, 발음: *KA-la-mos*)는 고대 그리스어로 파피루스에 글씨를 쓰던 '갈대 펜'을 뜻합니다. 도구는 필요할 때만 조용히 나타나고, 모든 문서는 표준 호환 GitHub Flavored Markdown(GFM) 형식으로 로컬에 저장됩니다.

---

## 주요 기능

### 실시간 미리보기 편집 (WYSIWYM)
- **단일 창 실시간 렌더링**(`ED-01`): 제목, **굵게**, *기울임*, ~~취소선~~, `인라인 코드`, 링크, 인용문, 구분선, 목록을 닫는 기호를 입력하는 즉시 렌더링합니다. 커서가 벗어나면 문법 기호를 숨기고, 돌아오면 부드럽게 다시 보여줍니다.
- **소스 모드**(`ED-02`): `Cmd+/`로 커서 위치를 유지한 채 언제든 순수 Markdown 소스 보기로 전환할 수 있습니다.
- **CJK 및 IME 친화적 편집**: 전각 문장부호 옆의 강조 구문을 정확히 처리하며, 한글·한자 등 IME 조합 중에는 장식 갱신을 일시 멈춰 화면 흔들림을 방지합니다. 수정하지 않은 파일은 기존 CRLF/LF 줄바꿈과 UTF-8 BOM을 그대로 보존합니다.
- **목록과 할 일 목록**(`ED-04`): 글머리 기호, 번호 매기기, 클릭으로 체크할 수 있는 GFM 할 일 목록(`- [ ]` / `- [x]`)을 지원합니다. `Tab` / `Shift+Tab`으로 들여쓰기를 조절하고 `Enter` / `Backspace`로 자연스럽게 목록과 인용문을 이어가거나 빠져나올 수 있습니다.
- **링크와 제목 북마크**(`ED-05`): 외부 URL(`http://`, `https://`, `mailto:`), 상대 경로 `.md` 링크, 문서 내 `#제목` 이동을 지원하며 `Cmd+Shift+C`로 제목 북마크 링크를 복사할 수 있습니다.
- **링크 자동 완성**: `[텍스트](`를 입력하면 사이드바에서 연 폴더(없으면 현재 파일이 있는 폴더)의 Markdown 파일을 퍼지 검색으로 걸러서 보여 주고, 선택하면 상대 경로를 삽입합니다. `](#`은 현재 문서의 제목 앵커(제목 북마크와 같은 규칙), `other.md#`은 해당 파일의 제목을 보여 줍니다. `↑` / `↓`, `Enter`, `Tab`, `Esc`로 조작하며, IME 조합 중이거나 코드·수식·Front Matter 안에서는 나타나지 않습니다. 저장하지 않은 새 문서에서는 앵커만 제공합니다. 자세한 내용은 [docs/links-and-outline.md](docs/links-and-outline.md)(번체 중국어)를 참고하세요.
- **깨진 링크 표시**: 라이브 미리보기에서 존재하지 않는 파일로 향하는 상대 경로 링크, 존재하지 않는 제목 앵커(이 문서의 `#제목` 또는 다른 파일의 `other.md#제목`), 찾을 수 없는 로컬 이미지를 빨간 점선 밑줄(이미지는 누락 자리 표시)로 표시하고, 마우스를 올리면 이유가 나타납니다. 외부 URL은 확인하지 않으며(네트워크에 연결하지 않음), 소스 모드에서는 표시하지 않습니다. Kalamos 밖에서 파일을 만들거나 삭제하거나 이름을 바꾸면 표시가 자동으로 갱신됩니다. 자세한 내용은 [docs/links-and-outline.md](docs/links-and-outline.md)(번체 중국어)를 참고하세요.
- **풍부한 블록과 실시간 `[TOC]`**(`ED-06`, `ED-07`): 인용문, 가로 구분선, 목록과 중첩 필드를 지원하며 클릭하면 바로 원문을 편집할 수 있는 YAML Front Matter 문서 정보 카드, 마우스 오버 미리보기 및 클릭 이동을 지원하는 각주, 제목 변경에 맞춰 자동 갱신되는 `[TOC]` 목차를 제공합니다.
- **이모지 자동 완성**(`ED-08`): `:name`을 입력하면 오프라인 GitHub `gemoji` 후보를 표시합니다(최초 사용 시 지연 로드).
- **자동 짝 맞추기**(`ED-09`): 영문 및 전각 괄호·따옴표(`() [] {} "" ''`, `「」『』（）【】《》“”‘’`, `Cmd+Opt+P`)와 Markdown 기호 `* _ ` ~` 및 코드 펜스(`Cmd+Opt+Shift+P`)를 모두 기본으로 자동 완성합니다. 자동 완성 직후 `Cmd+Z` / `Ctrl+Z`를 누르면 자동으로 붙은 닫는 기호만 제거됩니다. 기존 텍스트를 수정할 때는 방해하지 않습니다(같은 줄 앞쪽에 짝이 없는 기호가 있거나 코드, 수식, Front Matter, 링크 URL, HTML 안에서는 자동 완성하지 않습니다). 줄 맨 앞에서 ```` ``` ```` 를 입력하고 Enter를 누르면 닫는 펜스도 붙습니다. Preferences에서 끌 수 있습니다.
- **`/` 삽입 메뉴**: 빈 줄 맨 앞에서 `/`를 입력하고 한국어·영어·중국어 키워드로 퍼지 검색(`/table`, `/code`, `/math`, `/template`, `/snippet` 등)하면 제목, 목록, 인용, 표, 코드 블록, 수식 블록, Mermaid 다이어그램, 구분선, 각주, 이미지, 템플릿, 코드 스니펫을 바로 삽입할 수 있어 문법을 외울 필요가 없습니다. 삽입은 `Cmd+Z` / `Ctrl+Z` 한 번으로 되돌릴 수 있고, Preferences에서 끌 수 있습니다.

### 스마트 붙여넣기
- **웹 콘텐츠를 Markdown으로 붙여넣기**: 웹 페이지, Google Docs, Microsoft Word, GitHub에서 복사한 내용을 평소처럼 붙여넣으면(`Cmd+V` / `Ctrl+V`) 클립보드의 HTML을 깔끔한 GFM Markdown으로 변환합니다. 제목, 굵게, 기울임, 취소선, 인라인 코드와 코드 블록(언어를 알 수 있으면 언어 표기 유지), 링크(`utm_*` 등 추적 매개변수 자동 제거), 원격 이미지 URL, 목록과 할 일 목록, 인용문, 표를 지원합니다. Google Sheets나 Excel의 표도 구조를 유지합니다. 병합된 셀은 공백으로 채워 모든 값이 원래 열에 남고, 셀 안의 줄바꿈도 보존됩니다. 줄바꿈이나 문단으로 나눠 「・」, 「-」로 늘어놓은 항목은 Markdown 목록으로 변환됩니다. 코드 블록, 인라인 코드, 수식, YAML Front Matter, 표 안에 붙여넣거나 Kalamos에서 직접 복사한 Markdown을 붙여넣을 때는 항상 일반 텍스트 그대로 붙여넣습니다. `Cmd+Z` / `Ctrl+Z` 한 번으로 붙여넣은 내용 전체를 되돌릴 수 있습니다.
- **일반 텍스트로 붙여넣기**(`Cmd+Opt+Shift+V` / `Ctrl+Alt+Shift+V`, **Edit > Paste as Plain Text**): 아무 변환 없이 클립보드의 텍스트를 그대로 붙여넣습니다. 스마트 붙여넣기를 끄려면 **Preferences → Editor**에서 **Convert pasted web content to Markdown** 선택을 해제하세요. 자세한 내용은 [docs/smart-paste.md](docs/smart-paste.md)(번체 중국어)를 참고하세요.

### 표 편집
- **WYSIWYG GFM 표**(`BL-01`): 셀 안에서 바로 내용을 편집하고 `Tab`, `Shift+Tab`, `Enter`로 이동할 수 있으며 `Cmd+Enter`로 표 밖으로 빠져나옵니다.
- **빠른 표 삽입**: `Cmd+Opt+T`로 표 삽입 대화상자(그리드 선택기 또는 행/열 입력)를 열거나, `|a|b|`를 입력하고 `Enter`를 눌러 즉시 표로 변환할 수 있습니다.
- **플로팅 툴바와 컨텍스트 메뉴**: 표 안에 커서가 있으면 본문을 가리지 않도록 표 위쪽 여백에 툴바가 나타나며(스크롤 위치 보정으로 화면 튐 방지), 우클릭 메뉴에서도 동일한 기능을 제공합니다.
- **구조 편집 및 정렬**: 행·열 추가/삭제, 경계 드래그로 열 너비 조절, 왼쪽/가운데/오른쪽 정렬 토글, 열 좌우 이동, 표 삭제를 지원합니다. 모든 작업은 한 번의 Undo로 되돌릴 수 있으며 전각 문자 너비(너비 2)를 반영해 Markdown 소스의 파이프도 깔끔하게 정렬합니다. 자세한 내용은 [docs/tables.md](docs/tables.md)를 참고하세요.
- **표 열 정렬**: 표 툴바나 컨텍스트 메뉴에서 해당 열을 오름차순 또는 내림차순으로 정렬합니다. 숫자, 날짜, 텍스트(중국어 획순과 자연수 순서 포함, "제2장"이 "제10장"보다 앞에 옵니다)를 지원하고, 빈 셀은 항상 맨 뒤에 두며, 값이 같은 행은 원래 순서를 유지합니다. `Cmd+Z` / `Ctrl+Z` 한 번으로 되돌릴 수 있습니다.

<p align="center">
  <img src="site/assets/screenshots/table-editor.png" alt="플로팅 툴바가 표시된 Kalamos 표 편집기" width="760" />
</p>

### 수식, 다이어그램, 코드 블록
- **코드 블록**(`BL-02`): `@codemirror/language-data` 기반 100여 개 언어 구문 강조와 저채도 테마 배색을 제공하며 `Cmd+Opt+L`로 줄 번호를 켜고 끌 수 있습니다.
- **코드 블록 툴바**: 커서가 코드 블록에 들어가면 툴바가 나타나 언어 검색·전환, 파일 이름 설정(커서가 벗어나면 블록 위에 표시), 선택한 줄 강조(줄 번호 클릭도 가능), 줄을 추가/삭제로 표시(초록·빨강), 한 번에 복사(표시가 없는 깔끔한 코드가 복사됨)를 할 수 있습니다. 문법은 Kalamos가 대신 써 주며, 모든 동작은 `Cmd+Z` / `Ctrl+Z` 한 번으로 되돌릴 수 있고 PDF로 내보낼 때도 파일 이름과 강조가 유지됩니다.
- **로컬 소스 코드 인용**: **Paragraph > Insert Code Snippet…**(또는 `/snippet`)으로 폴더 안의 파일을 검색하고, 미리보기에서 줄을 드래그(또는 `40-62`처럼 입력)해 선택하면 그 줄이 삽입되고 파일과 줄 범위가 함께 기록됩니다. 나중에 원본 파일이 바뀌면 블록에 "Source file changed"가 표시되고, "Update from source"를 누르면 갱신됩니다(되돌리기 가능). 문서는 절대 자동으로 고쳐지지 않으며, 갱신 여부는 직접 정합니다. 로컬 파일만 읽고 네트워크에는 연결하지 않습니다.
- **수학 수식**(`BL-03`): 오프라인 MathJax 3 SVG로 인라인 `$...$` 및 블록 `$$...$$` 수식을 렌더링합니다. `ams`, `mhchem`(화학식), `bbox`, `newcommand` 확장을 포함하며, 뷰포트에 보이는 수식만 지연 렌더링하고 편집 중인 블록 아래에 실시간 미리보기를 표시합니다. `Cmd+Opt+N`으로 AMS 자동 번호 매기기를 전환할 수 있습니다.
- **다이어그램**(`BL-04`): `mermaid`, `flow`(flowchart.js 문법), `sequence`(js-sequence-diagrams 문법)를 현재 테마 색상에 맞춘 안전한 SVG로 오프라인 렌더링하며, 디바운스 미리보기와 줄 번호가 포함된 구문 오류 메시지를 제공합니다.

<p align="center">
  <img src="site/assets/screenshots/math-diagrams.png" alt="MathJax 수식과 Mermaid 다이어그램 렌더링" width="760" />
</p>

### 이미지와 커스텀 업로드
- **인라인 이미지 미리보기**(`IM-01`): 로컬 및 원격 이미지를 문서 안에서 바로 표시합니다.
- **드래그 앤 드롭 및 붙여넣기**(`IM-02`): 이미지를 끌어다 놓거나 붙여넣으면 문서 옆 `assets/` 폴더(또는 **Preferences > Images**의 **Pasted image folder**로 지정한 폴더)에 저장하고, 편집기에서 바로 미리 볼 수 있는 상대 경로 링크를 삽입합니다. 폴더는 문서 기준 상대 경로(예: `_posts/`에 있는 Jekyll 글이면 `../images`), 절대 경로(예: `/path/to/blog/images`), `~`로 시작하는 경로를 쓸 수 있고, 비워 두면 `assets/`에 저장합니다. 폴더를 지정하면 붙여넣거나 끌어다 놓은 이미지는 자동 업로드되지 않으며, 필요할 때 **Upload Images**를 직접 실행하세요. 자세한 내용은 [docs/image-upload.md](docs/image-upload.md)를 참고하세요.
- **크기 및 배율 조절**(`IM-03`): `width`, `height`, `style="zoom: ...%"` 속성이 포함된 HTML `<img>` 태그를 지원합니다.
- **이미지 루트 폴더**(`IM-04`): `Cmd+Opt+R`(해제는 `Cmd+Opt+Shift+R`) 또는 YAML Front Matter의 `typora-root-url`로 정적 블로그용 `/` 기준 경로를 해석합니다.
- **커스텀 CLI 업로더**(`IM-05`): `Cmd+Opt+U`(또는 `uploadOnInsert` 옵션)로 PicGo CLI 같은 외부 명령을 실행해 로컬 이미지를 업로드하고 원격 URL로 자동 치환합니다. 보안을 위해 업로드 명령은 `settings.json`에서만 설정할 수 있습니다. 자세한 내용은 [docs/image-upload.md](docs/image-upload.md)를 참고하세요.

### 내보내기 및 가져오기
- **서식 있는 텍스트 / HTML로 복사**(`Cmd+Opt+Shift+C` / `Ctrl+Alt+Shift+C`, **편집 > 서식 있는 텍스트로 복사**): 선택한 영역 또는 전체 문서(YAML front matter 자동 제외)를 깔끔한 리치 텍스트 HTML과 일반 Markdown으로 클립보드에 복사해 Gmail, Google Docs, Medium, Notion, Facebook에 바로 붙여넣을 수 있습니다. MathJax 수식과 Mermaid 다이어그램은 PNG 이미지로 변환하며, 로컬 이미지는 업로더가 설정되어 있으면 자동 업로드하고 미설정 시 크기 제한이 적용된 `data:` URI로 오프라인 임베드합니다. 자세한 내용은 [docs/rich-text-copy.md](docs/rich-text-copy.md)를 참고하세요.
- **네이티브 PDF 내보내기**(`EX-01`, `Cmd+Shift+E`): A4 페이지네이션과 제목 계층에 맞춘 중첩 PDF 북마크(개요)를 자동 생성하며, 렌더링된 수식과 다이어그램도 그대로 포함합니다(macOS는 `WKWebView`·`NSPrintOperation`·`PDFKit`, Windows는 헤드리스 Microsoft Edge 또는 Google Chrome 사용).
- **Pandoc 내보내기**(`EX-02`, `Cmd+Opt+E`): **DOCX**, **ODT**(OpenOffice / LibreOffice), **LaTeX**, **MediaWiki**, **EPUB** 형식으로 내보낼 수 있습니다(Pandoc 별도 설치 필요). `[TOC]`, 로컬 이미지 경로, `<img>` 크기 속성을 자동으로 변환합니다.
- **Pandoc 가져오기**(`EX-03`, `Cmd+Opt+I`): **DOCX**, **ODT**, **EPUB**, **LaTeX**, **HTML**, **MediaWiki** 문서를 `$...$` / `$$...$$` 수식과 추출된 미디어가 포함된 깔끔한 GFM Markdown으로 가져옵니다(`--sandbox` 사용을 위해 Pandoc 2.15 이상 필요).
- **Finder / 파일 탐색기에서 보기**: PDF 또는 Pandoc 형식으로 내보내거나 문서를 가져오면 상태 표시줄의 완료 메시지 옆에 **Reveal in Finder**(Windows는 **Show in File Explorer**) 버튼이 나타납니다. 클릭하거나 키보드로 누르면 해당 폴더가 열리고 파일이 선택됩니다. 버튼은 몇 초 뒤 메시지와 함께 사라집니다.

<p align="center">
  <img src="site/assets/screenshots/copy-rich-text.png" alt="서식 있는 텍스트로 복사한 뒤 상태 표시줄에 복사 완료가 표시된 Kalamos" width="760" />
</p>

### 글쓰기 모드
- **슬라이드 보기**(`F5`): 저장하지 않은 변경 사항을 포함해 현재 Markdown 문서를 슬라이드로 봅니다. 슬라이드, 다이어그램 및 조작 버튼은 편집기와 같은 색상을 사용하며 사용자 지정 테마도 지원합니다. 빈 줄 다음에 `---`를 입력하여 페이지를 나눕니다. 최상위 구분선이 없으면 `##` 제목마다 새 슬라이드가 시작됩니다. `←` / `→`로 이동하고 `Esc`로 편집기에 돌아갑니다. 원격 이미지는 대체 텍스트로 표시합니다. 오프라인으로 볼 수 있도록 URL이나 Mermaid 노드 메타데이터가 포함된 다이어그램은 소스 코드로 표시합니다. 자세한 내용은 [docs/slides.md](docs/slides.md)(번체 중국어)를 참고하세요.
- **Ataraxia 집중 모드**(`WM-01`, `F8`): 현재 작성 중인 문단·목록 항목·선택 영역을 제외한 나머지 블록을 부드럽게 흐리게 표시합니다.
- **Stichos 타자기 모드**(`WM-02`, `F9`): 입력하는 동안 현재 커서 줄이 화면 세로 중앙에 머물도록 유지합니다.

### 테마 시스템
- **기본 제공 테마**(`TH-01`): **Papyros**(따뜻한 파피루스 라이트), **Melan**(따뜻한 먹색 다크), **Nyx**(거의 검은 다크), 시스템 자동 전환(`prefers-color-scheme`, 환경설정 → 모양에서 시스템 다크 모드로 Melan 또는 Nyx 선택 가능)을 지원하며 오픈소스 서체(`Source Serif 4`, `Noto Serif TC`, `Inter`, `Noto Sans TC`, `JetBrains Mono`)를 내장했습니다.
- **커스텀 CSS 테마**: `~/Library/Application Support/io.kalamos.app/themes/`(macOS) 또는 `%APPDATA%\io.kalamos.app\themes\`(Windows)에 `.css` 파일을 추가해 `--k-*` 변수, 글꼴 크기, 양쪽 정렬, 자동 제목 번호 등을 자유롭게 꾸밀 수 있습니다. 테마 메뉴 또는 `Ctrl+Cmd+T`(Windows는 `Ctrl+Alt+Shift+T`)로 전환합니다. 자세한 내용은 [docs/themes.md](docs/themes.md)를 참고하세요.

<p align="center">
  <img src="site/assets/screenshots/dark-theme-melan.png" alt="Kalamos Melan 다크 테마 화면" width="760" />
</p>

### 버전 기록과 외부 변경 감지
- **로컬 버전 기록**(**File > Browse Version History…**): 저장할 때마다 덮어쓰기 직전의 디스크 내용을 로컬에 보관합니다. 원하는 버전과 현재 내용을 줄 단위로 비교하고 현재 탭으로 복원할 수 있습니다(복원해도 바로 디스크에 쓰지 않으며 `Cmd+Z` / `Ctrl+Z`로 되돌릴 수 있습니다). 자동 저장 시에는 같은 파일당 5분에 최대 1개 버전만 보관합니다. 기본값은 파일당 50개 버전, 전체 200 MB이며 **Preferences → General**에서 켜고 끄기, 한도 조정, 전체 기록 삭제를 할 수 있습니다. 기록은 로컬 앱 데이터 폴더(`history/`)에만 저장됩니다. 자세한 내용은 [docs/version-history.md](docs/version-history.md)(번체 중국어)를 참고하세요.
- **외부 변경 감지**: 열려 있는 모든 파일을 감시합니다. 저장하지 않은 변경이 없으면 다른 앱에서 바뀐 내용을 커서와 스크롤 위치를 유지한 채 자동으로 다시 불러옵니다. 저장하지 않은 변경이 있으면 편집을 막지 않는 배너에서 **Keep My Version**(내 버전 유지) 또는 **Load Disk Version**(디스크 버전 불러오기)을 선택할 수 있고, 파일이 외부에서 삭제되거나 이름이 바뀌면 **Save As…**(다른 이름으로 저장) 또는 **Recreate at Original Path**(원래 위치에 다시 만들기)를 안내합니다. 선택하기 전까지 자동 저장은 일시 중지되며, 저장 전에는 항상 디스크 내용을 대조하므로 외부 변경을 모르는 사이에 덮어쓰지 않습니다. 자세한 내용은 [docs/external-changes.md](docs/external-changes.md)(번체 중국어)를 참고하세요.

<p align="center">
  <img src="site/assets/screenshots/version-history.png" alt="왼쪽에 버전 목록, 오른쪽에 선택한 버전과 현재 내용의 줄 단위 차이를 보여 주는 Kalamos 버전 기록 창" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/external-change.png" alt="외부 변경을 감지했을 때 Kalamos가 표시하는 충돌 배너. 내 버전 유지와 디스크 버전 불러오기를 선택할 수 있다" width="760" />
</p>

### 빠른 열기, 탭, 검색 및 파일 관리
- **빠른 열기 및 최근 파일**(`Cmd+P` / `Ctrl+P`): 열려 있는 폴더의 Markdown 파일을 퍼지 검색하고 일치한 문자를 강조 표시합니다(파일명·접두사·연속 일치 우선). 입력창이 비어 있을 때는 폴더에 관계없이 최근에 연 파일 최대 20개를 보여주며, `Enter`로 탭 규칙에 따라 열거나 `Cmd+Enter` / `Ctrl+Enter`로 항상 새 탭에서 열 수 있습니다. macOS와 Windows 네이티브 메뉴의 **파일 > 최근 항목 열기**(목록 지우기 포함)에서도 바로 열 수 있습니다.
- **다중 문서 탭**: 한 창에서 여러 문서를 동시에 편집합니다(`Cmd+T` / `Ctrl+T` 새 탭, `Cmd+Shift+T` / `Ctrl+Shift+T` 닫은 탭 다시 열기, `Cmd+W` / `Ctrl+W` 탭 닫기, `Ctrl+Tab` / `Ctrl+Shift+Tab` 탭 전환, 드래그로 순서 변경). 각 탭이 독립적인 실행 취소 기록·커서·스크롤 위치를 유지하며, 창을 닫거나 종료하기 전 저장되지 않은 변경 사항을 안내합니다.
- **탭 복원과 닫은 탭 다시 열기**: **Preferences → General**의 **On startup**이 **Reopen the last folder and tabs**(기본값)로 설정되어 있으면 저장된 탭의 경로, 순서, 활성 탭, 커서와 스크롤 위치를 기억했다가 다음 실행 때 복원합니다. 활성 탭이 아닌 탭은 전환할 때 불러오며, 없어졌거나 읽을 수 없는 파일은 건너뛰고 상태 표시줄로 알려 줍니다. **File > Reopen Closed Tab**(`Cmd+Shift+T` / `Ctrl+Shift+T`)으로 최근에 닫은 저장된 탭을 최대 20개까지, 마지막으로 닫은 탭부터 원래 위치·커서·스크롤 위치 그대로 다시 열 수 있습니다.
- **창 크기와 위치 기억**: 메인 창의 크기, 위치, 최대화/전체 화면 상태를 다음 실행 때 복원합니다. 원래 있던 외부 모니터를 분리했다면 주 모니터 가운데에 창을 엽니다.
- **찾기·바꾸기 및 폴더 검색**: 현재 문서 내 찾기(`Cmd+F` / `Ctrl+F`)와 찾기 및 바꾸기(`Cmd+Opt+F` / `Ctrl+Alt+F`), 사이드바에서 열려 있는 폴더 전체의 Markdown 파일을 검색하는 폴더 검색(`Cmd+Shift+F` / `Ctrl+Shift+F`)을 지원합니다.
- **네이티브 메뉴 막대와 환경설정**: macOS와 Windows 모두 네이티브 메뉴 막대를 제공하며, `Cmd+,` / `Ctrl+,`로 환경설정 창을 열어 일반·에디터·테마·이미지 옵션을 조정할 수 있습니다.
- **인터페이스 언어**: 처음 실행하거나 별도로 지정하지 않은 경우 시스템 언어를 따릅니다(OS 언어가 `zh`로 시작하면 번체 중국어, 그 외에는 영어). 언제든지 **Preferences → General → Interface language**(**偏好設定 → 一般 → 介面語言**)에서 번체 중국어와 영어를 전환할 수 있습니다. **Restart Now**를 선택하면 다시 시작한 뒤 앱과 네이티브 메뉴에 적용되며, **Later**를 선택하면 다음에 Kalamos를 열 때 적용됩니다.
- **자동 업데이트**: 앱 시작 후 백그라운드에서 서명된 새 버전을 확인하며(**Preferences → General**에서 켜고 끌 수 있음), **Kalamos > Check for Updates…**(macOS) 또는 **Help > Check for Updates…**(Windows) 메뉴에서 수동으로 확인할 수 있습니다. 다운로드와 설치 전에 항상 사용자에게 확인을 요청하고 서명을 검증하며, 저장되지 않은 문서를 확인한 뒤 설치하고 재시작합니다. *(`0.7.0` 이하 버전은 GitHub Releases에서 한 번 수동으로 업데이트해야 자동 업데이트를 사용할 수 있습니다. macOS 빌드는 ad-hoc 서명을 사용하므로 업데이트 후 Gatekeeper 재허용이 필요하면 **Kalamos.app**을 우클릭 → **열기**하거나 `xattr -cr /Applications/Kalamos.app`을 실행하세요.)*
- **화면 확대/축소**: `Ctrl` 키를 누른 채 마우스 휠을 굴려 인터페이스를 확대하거나 축소할 수 있으며(macOS·Windows 공통), **보기 > 확대 / 축소 / 실제 크기**(`Cmd+Shift+=` / `-` / `0` 또는 `Ctrl+Shift+=` / `-` / `0`)와 배율을 공유합니다.
- **사이드바**(`NV-01`, `NV-02`): `Cmd+Shift+L` / `Ctrl+Shift+L`로 토글하고 `Cmd+Shift+O` / `Ctrl+Shift+O`로 폴더를 엽니다. **파일 트리**, **파일 목록**(미리보기 발췌 포함), **개요**(`Cmd+Shift+1` / `Ctrl+Shift+1`), **폴더 검색** 탭을 제공하며 파일 생성·이름 변경·휴지통 이동과 외부 파일 변경 실시간 감지(iCloud Drive / Dropbox 폴더 호환)를 지원합니다.
- **이름 변경 시 다른 노트의 링크 갱신**: 사이드바에서 노트, 이미지, 폴더 이름을 바꾸면 영향을 받는 다른 노트의 링크를 "이전 → 이후" 목록으로 보여 주고, 확인한 뒤에 갱신합니다. 열려 있는 탭은 되돌릴 수 있는 편집으로 수정하고, 외부에서 변경된 파일은 건너뛰고 알려 주므로 덮어쓰지 않습니다.
- **템플릿으로 새 문서 만들기**: **File > New from Template…** 으로 템플릿 폴더의 `.md` 템플릿에서 문서를 만듭니다(기본값은 앱 데이터의 `templates/`이며, 처음 사용할 때 자동으로 만들어지고 예시 템플릿이 들어 있습니다. 환경설정에서 폴더를 바꾸거나 열 수 있습니다). `{{title}}`, `{{slug}}`, `{{date}}`, `{{datetime}}`, `{{year}}`, `{{month}}`, `{{day}}` 변수를 쓸 수 있고, front matter에 `kalamos-filename: "{{date}}-{{slug}}.md"` 를 적으면 파일 이름이 정해집니다(이 줄은 만들어진 문서에서 제거됩니다). 지정하지 않으면 제목 없는 탭으로 열립니다. 같은 이름의 파일은 절대 덮어쓰지 않고 `-2`를 붙인 이름을 제안합니다. 자세한 내용은 [docs/templates.md](docs/templates.md)(번체 중국어)를 참고하세요.
- **드래그로 섹션 순서 바꾸기**: 사이드바 개요에서 제목을 드래그하면 하위 섹션과 본문을 포함한 섹션 전체가 함께 이동하며, 놓일 위치가 삽입선으로 표시됩니다. 자기 하위 섹션 안으로는 옮길 수 없고, 제목 수준은 바뀌지 않으며, `Cmd+Z`를 한 번 누르면 되돌릴 수 있습니다. 개요 항목에 포커스가 있을 때 `Opt+↑` / `Opt+↓`(Windows는 `Alt+↑` / `Alt+↓`)로 같은 수준의 섹션과 자리를 바꿀 수 있습니다. 자세한 내용은 [docs/links-and-outline.md](docs/links-and-outline.md)(번체 중국어)를 참고하세요.
- **글자 수·단어 수 통계**(`NV-03`): 상태 표시줄에서 마크업을 제외한 실제 단어 수(CJK + 영문), 글자 수, 줄 수, 예상 읽기 시간을 실시간으로 보여주며 텍스트 선택 시 선택 영역 통계를 표시합니다.
- **안전한 저장과 충돌 복구**: 임시 파일 작성 후 원자적 이름 바꾸기 저장(저장 전 디스크 내용을 대조해 외부 변경을 덮어쓰지 않으며, 파일을 교체하기 직전에 한 번 더 확인하므로 다른 프로그램이 방금 쓴 변경도 덮어쓰지 않음), 저장된 파일의 1초 디바운스 자동 저장, 제목 없는 초안의 5초 간격 복구 스냅샷 및 재실행 시 원클릭 복원 배너를 지원합니다. 복구 파일을 복원할 때 파일이 외부에서 변경되었다면 덮어쓰지 않고 먼저 충돌 배너를 표시합니다.
- **키보드 단축키 모음**(macOS `⌥⌘/`, Windows `Ctrl+Alt+/`, **Help > Keyboard Shortcuts…**): 모든 단축키를 분류별로 보고 기능 이름이나 키로 검색할 수 있으며, 키 표기는 사용 중인 플랫폼에 맞게 표시됩니다.
- **환영 문서**: 새로 설치한 뒤 처음 실행하면 Kalamos의 기능을 소개하는 환영 문서를 제목 없는 탭으로 엽니다(디스크에 저장되지 않으며 번체 중국어와 영어 지원). **Help > Welcome Document**에서 언제든 다시 열 수 있습니다.
- **더 빨라진 시작**: 수식(MathJax), 다이어그램(Mermaid 등), 내보내기 관련 모듈을 처음 사용할 때 불러오도록 바꿔, 시작할 때 불러오는 메인 번들을 약 970 kB에서 약 390 kB로 줄였습니다.

<p align="center">
  <img src="site/assets/screenshots/quick-open.png" alt="퍼지 검색 강조 표시와 최근 파일 배지가 보이는 Kalamos Cmd+P 빠른 열기 패널" width="760" />
</p>

<p align="center">
  <img src="site/assets/screenshots/shortcuts.png" alt="분류별 단축키 목록과 검색창이 있는 Kalamos 키보드 단축키 모음" width="760" />
</p>

---

## 단축키 목록

| 분류 | 기능 | macOS | Windows |
| --- | --- | --- | --- |
| **파일 및 탭** | 새 문서 | `Cmd+N` | `Ctrl+N` |
| | 새 탭 | `Cmd+T` | `Ctrl+T` |
| | 닫은 탭 다시 열기 | `Cmd+Shift+T` | `Ctrl+Shift+T` |
| | 파일 열기 | `Cmd+O` | `Ctrl+O` |
| | 빠른 열기(퍼지 검색 및 최근 파일) | `Cmd+P` | `Ctrl+P` |
| | 사이드바에서 폴더 열기 | `Cmd+Shift+O` | `Ctrl+Shift+O` |
| | 저장 / 다른 이름으로 저장 | `Cmd+S` / `Cmd+Shift+S` | `Ctrl+S` / `Ctrl+Shift+S` |
| | 탭 닫기 | `Cmd+W` | `Ctrl+W` |
| | 다음 / 이전 탭 전환 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| | 환경설정 | `Cmd+,` | `Ctrl+,` |
| **검색** | 문서에서 찾기 | `Cmd+F` | `Ctrl+F` |
| | 찾기 및 바꾸기 | `Cmd+Opt+F` | `Ctrl+Alt+F` |
| | 다음 / 이전 찾기 | `Cmd+G` / `Cmd+Shift+G` | `Ctrl+G` / `Ctrl+Shift+G` |
| | 폴더에서 찾기 | `Cmd+Shift+F` | `Ctrl+Shift+F` |
| **보기 및 모드** | 소스 모드 전환 | `Cmd+/` | `Ctrl+/` |
| | 사이드바 표시/숨기기 | `Cmd+Shift+L` | `Ctrl+Shift+L` |
| | 개요 표시/숨기기 | `Cmd+Shift+1` | `Ctrl+Shift+1` |
| | 개요: 섹션 이동(개요에 포커스가 있을 때) | `Opt+↑` / `Opt+↓` | `Alt+↑` / `Alt+↓` |
| | 테마 순환 전환 | `Ctrl+Cmd+T` | `Ctrl+Alt+Shift+T` |
| | 슬라이드 보기 | `F5` | `F5` |
| | Ataraxia 집중 모드 | `F8` | `F8` |
| | Stichos 타자기 모드 | `F9` | `F9` |
| | 확대 / 축소 / 실제 크기 | `Cmd+Shift+=` / `-` / `0` | `Ctrl+Shift+=` / `-` / `0` |
| | 마우스 휠로 확대 / 축소 | `Ctrl` + 휠 | `Ctrl` + 휠 |
| **편집** | 일반 텍스트로 붙여넣기 | `Cmd+Opt+Shift+V` | `Ctrl+Alt+Shift+V` |
| **서식 및 목록** | 제목 1–6 / 본문 문단 | `Cmd+1`–`6` / `Cmd+0` | `Ctrl+1`–`6` / `Ctrl+0` |
| | 굵게 / 기울임 / 취소선 | `Cmd+B` / `Cmd+I` / `Cmd+Shift+D` | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+D` |
| | 인라인 코드 | `Cmd+Shift+`` ` `` | `Ctrl+Shift+`` ` `` |
| | 링크 삽입/해제 | `Cmd+K` | `Ctrl+K` |
| | 번호 / 글머리 / 할 일 목록 | `Cmd+Shift+[` / `Cmd+Shift+]` / `Cmd+Shift+X` | `Ctrl+Shift+[` / `Ctrl+Shift+]` / `Ctrl+Shift+X` |
| | 목록 들여쓰기 / 내어쓰기 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | 제목 북마크 링크 복사 | `Cmd+Shift+C` | `Ctrl+Shift+C` |
| **블록 및 입력** | 코드 블록 / 수식 블록 / 인용문 | `Cmd+Opt+C` / `B` / `Q` | `Ctrl+Alt+C` / `B` / `Q` |
| | 코드 줄 번호 전환 | `Cmd+Opt+L` | `Ctrl+Alt+L` |
| | 수식 자동 번호 매기기 전환 | `Cmd+Opt+N` | `Ctrl+Alt+N` |
| | 괄호 / Markdown 기호 자동 짝 전환 | `Cmd+Opt+P` / `Cmd+Opt+Shift+P` | `Ctrl+Alt+P` / `Ctrl+Alt+Shift+P` |
| **표** | 표 삽입 대화상자 | `Cmd+Opt+T` | `Ctrl+Alt+T` |
| | 다음 / 이전 셀 이동 | `Tab` / `Shift+Tab` | `Tab` / `Shift+Tab` |
| | 표 밖으로 나가기 | `Cmd+Enter` | `Ctrl+Enter` |
| | 위 / 아래에 행 추가 | `Cmd+Opt+↑` / `Cmd+Opt+↓` | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| | 왼쪽 / 오른쪽에 열 추가 | `Cmd+Opt+←` / `Cmd+Opt+→` | `Ctrl+Alt+←` / `Ctrl+Alt+→` |
| | 행 / 열 삭제 | `Cmd+Shift+Backspace` / `Cmd+Opt+Backspace` | `Ctrl+Shift+Backspace` / `Ctrl+Alt+Backspace` |
| | 열 왼쪽 / 가운데 / 오른쪽 정렬 | `Cmd+Opt+Shift+←` / `↑` / `→` | `Ctrl+Alt+Shift+←` / `↑` / `→` |
| **이미지** | 이미지 루트 폴더 설정 / 해제 | `Cmd+Opt+R` / `Cmd+Opt+Shift+R` | `Ctrl+Alt+R` / `Ctrl+Alt+Shift+R` |
| | 로컬 이미지 업로드 | `Cmd+Opt+U` | `Ctrl+Alt+U` |
| **내보내기/가져오기** | 서식 있는 텍스트 / HTML로 복사 | `Cmd+Opt+Shift+C` | `Ctrl+Alt+Shift+C` |
| | PDF 내보내기(북마크 포함) | `Cmd+Shift+E` | `Ctrl+Shift+E` |
| | Pandoc 내보내기(DOCX/ODT/LaTeX/Wiki/EPUB) | `Cmd+Opt+E` | `Ctrl+Alt+E` |
| | Pandoc 가져오기 | `Cmd+Opt+I` | `Ctrl+Alt+I` |
| **도움말** | 키보드 단축키 모음 | `Cmd+Opt+/` | `Ctrl+Alt+/` |

> **전체 단축키 목록**: 앱에서 `Cmd+Opt+/`(Windows는 `Ctrl+Alt+/`)를 누르거나 **Help > Keyboard Shortcuts…**를 선택하면 모든 단축키를 분류별로 보고 검색할 수 있습니다.

> **빠른 열기 패널 내 조작**: `↑` / `↓`(macOS에서는 `Ctrl+N` / `Ctrl+P`도 지원)로 항목을 이동하고, `Enter`로 열기, `Cmd+Enter` / `Ctrl+Enter`로 항상 새 탭에서 열기, `Esc`로 닫고 원래 커서 위치로 돌아갑니다.

> **macOS 휠 확대/축소 참고**: macOS에서 **손쉬운 사용 → 확대/축소 → 보조 키와 함께 스크롤 제스처를 사용하여 확대/축소**(기본 보조 키는 `Control`)가 켜져 있으면 `Ctrl` + 휠 제스처가 시스템에 먼저 가로채집니다.

---

## 시스템 요구사항

- **macOS**: Apple Silicon(`aarch64`, M1 / M2 / M3 / M4) 또는 Intel(`x64`).
- **Windows (실험적)**: **Windows 10 / 11 (x64)** 및 **Microsoft Edge WebView2 런타임**(Windows 11에 기본 탑재되며, Windows 10에서 미설치된 경우 `.exe` / `.msi` 설치 프로그램에 포함된 부트스트래퍼가 자동으로 다운로드·설치합니다). 북마크 포함 A4 PDF 내보내기에는 **Microsoft Edge**(또는 대체로 Google Chrome)를 사용합니다.
- **선택 사항**: DOCX / ODT / LaTeX / MediaWiki / EPUB 내보내기·가져오기에는 **Pandoc**이 필요합니다(가져오기는 2.15 이상).

## 설치 방법

### macOS (Apple Silicon / Intel)

1. [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest)에서 사용하는 Mac에 맞는 `.dmg` 파일을 다운로드합니다:
   - **Apple Silicon (M1 / M2 / M3 / M4)**: `Kalamos_<버전>_aarch64.dmg`
   - **Intel Mac**: `Kalamos_<버전>_x64.dmg`
   - *(선택)* `SHA256SUMS.txt`로 SHA-256 체크섬을 검증할 수 있습니다.
2. `.dmg`를 열고 **Kalamos.app**을 `/Applications` 폴더로 드래그합니다.
3. **공증되지 않은 앱 열기**: 현재 릴리스 빌드는 ad-hoc 서명만 적용되어 있으며 Apple 공증(Notarization)이 완료되지 않아 최초 실행 시 macOS Gatekeeper가 차단할 수 있습니다. 아래 방법 중 하나로 열어 주세요:
   - **방법 A (Finder)**: **Kalamos.app**을 우클릭(또는 Control+클릭) → **열기** → 확인 창에서 **열기** 선택(또는 **시스템 설정 → 개인정보 보호 및 보안**에서 **확인 없이 열기** 클릭).
   - **방법 B (터미널)**: 격리 속성을 제거합니다:
     ```bash
     xattr -cr /Applications/Kalamos.app
     ```
4. **.md 기본 앱으로 설정**: Finder에서 아무 `.md` 파일을 선택 → **정보 가져오기**(⌘I) → **다음으로 열기**에서 **Kalamos** 선택 → **모두 변경…**. 이후 `.md` 더블클릭, Dock 아이콘에 드롭, `open -a Kalamos 파일.md`로 Kalamos에서 열립니다.

### Windows (x64 — 실험적)

> **실험적 · 미서명**: Windows 버전은 현재 **실험적**이며 **코드 서명이 되어 있지 않습니다**. 설치 프로그램을 실행할 때 Windows Defender SmartScreen 경고가 표시되면 **추가 정보** → **실행**을 클릭하세요.

1. [GitHub Releases](https://github.com/kkdai/Kalamos/releases/latest)에서 Windows 설치 파일을 다운로드합니다:
   - **NSIS 설치 프로그램(권장, 관리자 권한 불필요)**: `Kalamos_<버전>_x64-setup.exe`
   - **MSI 설치 프로그램**: `Kalamos_<버전>_x64_en-US.msi`
   - *(선택)* `SHA256SUMS.txt`로 SHA-256 체크섬을 검증할 수 있습니다.
2. 설치 프로그램을 실행합니다. Windows Defender SmartScreen 경고가 나타나면 **추가 정보** → **실행**을 클릭하세요.
3. **WebView2 및 PDF 내보내기**: Windows 11에는 **WebView2**와 **Microsoft Edge**가 기본 포함되어 있습니다. 일부 Windows 10 환경(LTSC 또는 구버전 등)에 WebView2가 없는 경우 `.exe` / `.msi` 설치 프로그램에 포함된 부트스트래퍼가 자동으로 설치합니다. 북마크 포함 헤드리스 A4 PDF 내보내기에는 Microsoft Edge(또는 Google Chrome)를 사용합니다.
4. **파일 연결**: 설치 프로그램이 `.md`, `.markdown`, `.mdown`, `.mkd`, `.mkdn`, `.mdwn`, `.mdtxt` 확장자를 자동 연결합니다. 파일 탐색기에서 더블클릭하거나 **Kalamos로 열기**를 선택하면 실행 중인 창에서 열립니다.
5. **설정 및 커스텀 테마**: `%APPDATA%\io.kalamos.app\`(`settings.json`, `themes\*.css`)에 저장됩니다.

---

## 소스에서 빌드하기

### 사전 요구사항
- **macOS**(Xcode Command Line Tools: `xcode-select --install`) 또는 **Windows 10/11 (x64)**(Visual Studio 2022 C++ Build Tools 및 WebView2)
- **Node.js** 22 이상 및 npm
- **Rust** stable 툴체인 (`rustup`)
- **Pandoc** *(선택)* — DOCX / ODT / LaTeX / MediaWiki / EPUB 내보내기·가져오기 사용 시에만 필요(가져오기는 2.15 이상 필요):
  ```bash
  # macOS
  brew install pandoc
  # Windows
  winget install JohnMacFarlane.Pandoc
  ```

### 빌드 명령어
```bash
npm ci
npm run tauri build
```

생성된 설치 파일은 `src-tauri/target/release/bundle/` 경로에 저장됩니다(macOS는 `.app` / `.dmg`, Windows는 `msi/*.msi` 및 `nsis/*-setup.exe`, 단일 실행 파일은 `src-tauri/target/release/kalamos.exe`).

---

## 개발 및 테스트 명령어

```bash
# 프런트엔드 Vite 개발 서버 실행 (포트 1420, 브라우저에서 인메모리 IPC mock 사용)
npm run dev

# Tauri 데스크톱 앱 개발 모드 실행
npm run tauri dev

# TypeScript 타입 검사 및 프런트엔드 빌드
npm run build

# 프런트엔드 단위 테스트 (Vitest)
npm test

# E2E 테스트 (Playwright, IPC mock 환경)
npm run test:e2e

# Rust 백엔드 테스트 및 Clippy 검사
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# 10,000줄 대용량 문서 성능 벤치마크
npm run bench
```

---

## 알려진 제한사항

- **플랫폼 지원(macOS 및 실험적 Windows)**: macOS는 `WKWebView`, `NSPrintOperation`, `PDFKit`으로 북마크 포함 PDF를 내보내며, Windows는 헤드리스 Microsoft Edge(또는 Google Chrome)로 A4 페이지네이션과 `<h1>`–`<h6>` 기반 PDF 북마크 개요를 생성합니다.
- **환경설정 및 CLI 업로더 설정**: 일반·에디터·테마·이미지 설정은 환경설정 창(`Cmd+,` / `Ctrl+,`)에서 변경할 수 있으며 `~/Library/Application Support/io.kalamos.app/settings.json`(Windows는 `%APPDATA%\io.kalamos.app\settings.json`)에 저장됩니다. 보안을 위해 CLI 이미지 업로더 설정(`uploadCommand`, `uploadArgs`)은 `settings.json`을 직접 편집해야 합니다.
- **Pandoc 별도 설치 필요**: 다중 형식 내보내기(`EX-02`) 및 가져오기(`EX-03`)는 Pandoc을 따로 설치해야 합니다(샌드박스 가져오기는 2.15 이상).
- **미공증 · 미서명 빌드**: 배포된 macOS `.dmg`는 Apple 공증이 없어 최초 실행 시 우클릭 → **열기**로 허용해야 합니다. Windows 빌드는 실험적이며 미서명 상태이므로 SmartScreen 경고가 표시됩니다(**추가 정보** → **실행**).
- **iPic 프리셋 미내장**: macOS iPic 기본 프리셋은 없으며, 표준 출력으로 URL을 반환하는 모든 CLI 업로더를 `uploadCommand`로 연결할 수 있습니다.
- **설계상 제외된 항목**: 계정 시스템, 자체 클라우드 동기화(iCloud / Dropbox 로컬 폴더 활용), 실시간 공동 편집, 플러그인 마켓, 내장 AI 도우미는 포함하지 않습니다.

---

## 문서

- 제품 요구사항 정의서: [docs/PRD.md](docs/PRD.md)
- 표 편집 가이드: [docs/tables.md](docs/tables.md)
- 코드 블록과 스니펫 가이드: [docs/code-blocks.md](docs/code-blocks.md)
- `/` 삽입 메뉴 가이드: [docs/slash-menu.md](docs/slash-menu.md)
- 서식 있는 텍스트 복사 가이드: [docs/rich-text-copy.md](docs/rich-text-copy.md)
- 스마트 붙여넣기 가이드: [docs/smart-paste.md](docs/smart-paste.md)
- 링크와 개요 가이드: [docs/links-and-outline.md](docs/links-and-outline.md)
- 템플릿 가이드: [docs/templates.md](docs/templates.md)
- 슬라이드 보기 가이드: [docs/slides.md](docs/slides.md)
- 로컬 버전 기록 가이드: [docs/version-history.md](docs/version-history.md)
- 외부 변경 감지 가이드: [docs/external-changes.md](docs/external-changes.md)
- 커스텀 CSS 테마 가이드: [docs/themes.md](docs/themes.md)
- 이미지 업로드 설정 가이드: [docs/image-upload.md](docs/image-upload.md)

---

## 후원하기

Kalamos는 무료 오픈소스 프로젝트입니다. 마음에 드셨다면 커피 한 잔으로 응원해 주세요. 앞으로도 무료 제품을 계속 만들어 가는 데 큰 힘이 됩니다.

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/evanlin)

---

## 라이선스

[MIT 라이선스](LICENSE)로 배포됩니다.
