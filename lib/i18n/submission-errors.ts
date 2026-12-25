import type { Language } from "@/components/language-provider";

export type SubmissionErrorsCopy = Record<string, string>;

const submissionErrorsCopy: Record<Language, SubmissionErrorsCopy> = {
  ko: {
    unauthorized: "로그인이 만료되었거나 인증되지 않았습니다. 다시 로그인해 주세요.",
    csrf_origin_mismatch: "요청 출처 검증에 실패했습니다. 페이지를 새로 고친 후 다시 시도하세요.",
    invalid_repository:
      "저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식을 사용하세요.",
    invalid_release_tag: "대상 릴리스 태그를 선택해 주세요.",
    invalid_preview_overrides:
      "닉네임(공식 사칭 금지), 홈페이지/지원 HTTPS URL 또는 요약 형식을 확인해 주세요.",
    publisher_verification_failed: "이 저장소에 대한 게시 권한 검증에 실패했습니다.",
    release_not_found: "선택한 태그의 공개 릴리스를 찾을 수 없습니다.",
    asset_not_found: "선택한 .jar 또는 .zip 자산을 릴리스에서 찾을 수 없습니다.",
    ambiguous_asset: "릴리스에 여러 .jar 또는 .zip 자산이 있습니다. 하나를 명시적으로 선택하세요.",
    preflight_failed:
      "플러그인 패키지가 하나 이상의 계약 또는 보안 사전 검사를 통과하지 못했습니다.",
    submission_rate_limited:
      "열려 있는 제출 PR 수가 한도를 초과했습니다. 기존 PR 처리 후 다시 시도하세요.",
    github_oauth_config_missing: "서버에 GitHub OAuth가 구성되어 있지 않습니다.",
    github_app_config_missing: "서버에 제출용 GitHub App 봇이 구성되어 있지 않습니다.",
    github_api_error: "GitHub API 통신 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.",
    untrusted_download_host:
      "릴리스 자산 다운로드 호스트가 신뢰할 수 있는 GitHub 도메인이 아닙니다.",
    redirect_limit_exceeded: "다운로드 리디렉션 횟수 제한을 초과했습니다.",
    artifact_size_invalid:
      "플러그인 자산 크기가 허용 범위(.jar 100 MiB / Python .zip 32 MiB)를 벗어났습니다.",
    artifact_hash_conflict:
      "동일 버전의 호스팅 릴리스가 이미 다른 바이트로 존재합니다. plugin.json 버전을 올려 주세요.",
    tag_resolution_failed: "릴리스 태그의 40자리 커밋 SHA를 확인할 수 없습니다.",
    unsupported_rar_archive:
      "RAR는 독점 압축 포맷입니다. 빌드된 .jar 파일, .zip 압축 파일 또는 압축 해제된 폴더를 직접 업로드해 주세요.",
    unsupported_7z_archive:
      "7z 압축은 지원되지 않습니다. .jar, .zip 또는 폴더를 직접 업로드해 주세요.",
    unsupported_tar_gz_archive:
      "tar.gz 압축은 지원되지 않습니다. .jar, .zip 또는 폴더를 직접 업로드해 주세요.",
    empty_package: "업로드된 패키지가 비어 있습니다.",
    package_too_large:
      "업로드된 패키지가 허용 한도(Java .jar 100 MiB, Python .zip 32 MiB 압축 / 128 MiB 압축 해제 / 2,048개 항목 / plugin.json 64 KiB)를 초과했습니다.",
    invalid_archive_format: "올바른 .jar 또는 .zip 아카이브 파일이 아닙니다.",
    ambiguous_nested_jars:
      "압축 파일/폴더 안에 여러 개의 플러그인 .jar가 있습니다. 제출할 .jar 하나만 선택해 주세요.",
    uncompiled_java_source:
      "컴파일되지 않은 .java 소스 폴더입니다. 먼저 ./gradlew build (또는 gradlew.bat build)를 실행한 뒤 build/libs/의 .jar 파일을 업로드해 주세요.",
    python_script_not_standalone_plugin:
      "독립 플러그인 매니페스트(META-INF/turboism/plugin.json)가 없는 스크립트 파일입니다.",
    missing_plugin_descriptor: "패키지 내부에서 META-INF/turboism/plugin.json을 찾을 수 없습니다.",
    unsafe_entry_path: "아카이브 내부에 허용되지 않는 상대 경로가 포함되어 있습니다.",
    invalid_chunk_upload: "분할 업로드 요청 매개변수가 올바르지 않습니다.",
    invalid_chunked_upload: "분할 업로드 메타데이터가 올바르지 않습니다.",
    invalid_chunk_receipt: "분할 업로드 토큰이 만료되었거나 유효하지 않습니다. 다시 검증해 주세요.",
    chunk_integrity_failed: "분할 업로드 SHA-256 무결성 검증에 실패했습니다. 다시 시도해 주세요.",
    invalid_visibility_request: "공개 상태 변경 요청 형식이 올바르지 않습니다.",
    invalid_metadata_request:
      "플러그인 기본 정보 수정 요청이 올바르지 않습니다. 표시 이름, HTTPS URL, 카테고리, 태그 및 요약을 확인해 주세요.",
    catalog_signing_not_configured:
      "서버에 카탈로그 서명 키가 구성되어 있지 않아 즉시 업데이트할 수 없습니다.",
    plugin_not_found: "디렉터리에서 해당 플러그인을 찾을 수 없습니다.",
    not_plugin_owner: "이 플러그인의 공개 상태를 변경할 권한이 없습니다.",
    slug_collision:
      "해당 디렉터리 슬러그는 이미 다른 작성자가 사용 중입니다. 다른 슬러그를 입력해 주세요.",
    unknown: "요청을 처리하는 중 예기치 않은 오류가 발생했습니다.",
  },
  en: {
    unauthorized: "Authentication required or session expired. Please sign in again.",
    csrf_origin_mismatch: "Same-origin check failed. Reload the page and retry.",
    invalid_repository:
      "Invalid repository format. Use owner/repo or https://github.com/owner/repo.",
    invalid_release_tag: "Please select a target release tag.",
    invalid_preview_overrides:
      "Check your custom nickname (no official brand impersonation), HTTPS homepage/support URLs, or summary overrides.",
    publisher_verification_failed: "Publisher verification failed for this repository.",
    release_not_found: "Eligible non-draft release for this tag was not found.",
    asset_not_found: "Selected .jar or .zip asset was not found on this release.",
    ambiguous_asset: "Multiple .jar or .zip assets exist on this release. Select one explicitly.",
    preflight_failed: "Plugin package failed one or more preflight contract or security checks.",
    submission_rate_limited:
      "You have reached the maximum number of open submission pull requests.",
    github_oauth_config_missing: "GitHub OAuth credentials are not configured on this server.",
    github_app_config_missing:
      "GitHub submission bot credentials are not configured on this server.",
    github_api_error: "GitHub API request failed. Please try again shortly.",
    untrusted_download_host: "Release download redirected to an untrusted host.",
    redirect_limit_exceeded: "Release download exceeded the redirect limit.",
    artifact_size_invalid:
      "Plugin asset size is outside the allowed range (<= 100 MiB for .jar, <= 32 MiB for Python .zip).",
    artifact_hash_conflict:
      "A hosted release for this version already exists with different bytes. Bump the version in plugin.json first.",
    tag_resolution_failed: "Could not resolve the 40-character commit SHA for this release tag.",
    unsupported_rar_archive:
      "RAR uses proprietary compression. Please upload the built .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    unsupported_7z_archive:
      "7z archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    unsupported_tar_gz_archive:
      "Gzip/tar archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    empty_package: "Uploaded package contains no plugin files.",
    package_too_large:
      "Uploaded package exceeds the allowed limits (Java .jar <= 100 MiB; Python .zip <= 32 MiB compressed, 128 MiB uncompressed, 2,048 entries, 64 KiB plugin.json).",
    invalid_archive_format: "Uploaded file is not a valid .jar or .zip archive.",
    ambiguous_nested_jars:
      "Multiple plugin .jar files were found inside the archive/folder. Please upload only the target .jar file.",
    uncompiled_java_source:
      "This package contains uncompiled .java source files without compiled .class bytecode. Run './gradlew build' (or 'gradlew.bat build') first and upload the .jar from build/libs/.",
    python_script_not_standalone_plugin:
      "Detected script files without META-INF/turboism/plugin.json. Standalone directory plugins require a valid plugin descriptor and entrypoint.",
    missing_plugin_descriptor:
      "Missing required META-INF/turboism/plugin.json inside the uploaded package.",
    unsafe_entry_path: "Archive or folder contains an unsafe relative file path.",
    invalid_chunk_upload: "Chunk upload parameters are invalid or out of bounds.",
    invalid_chunked_upload: "Chunked upload manifest is invalid.",
    invalid_chunk_receipt:
      "Staged upload receipt expired or is invalid. Please re-run verification.",
    chunk_integrity_failed: "Chunk SHA-256 integrity check failed during transfer. Please retry.",
    slug_collision:
      "This directory slug is already claimed by another author. Please choose a unique slug.",
    invalid_visibility_request: "Invalid visibility update request payload.",
    invalid_metadata_request:
      "Invalid plugin metadata update request. Check display name, HTTPS URLs, category, tags, and summaries.",
    catalog_signing_not_configured:
      "Catalog signing key is not configured on this server for instant metadata updates.",
    plugin_not_found: "This plugin could not be found in the directory registry.",
    not_plugin_owner: "You do not have permission to change visibility for this plugin.",
    unknown: "An unexpected error occurred while processing your request.",
  },
  zh: {
    unauthorized: "登录状态已失效或未登录，请重新使用 GitHub 登录。",
    csrf_origin_mismatch: "同源校验未通过，请刷新页面后重试。",
    invalid_repository: "仓库格式无效，请输入 owner/repo 或 https://github.com/owner/repo。",
    invalid_release_tag: "请选择目标 Release Tag。",
    invalid_preview_overrides:
      "请检查自定义昵称（禁止包含官方保留字样）、自定义 HTTPS 网址或多语言简介格式。",
    publisher_verification_failed: "无法核验您对该仓库的发布归属权限。",
    release_not_found: "未找到对应 Tag 的可用公开 Release。",
    asset_not_found: "在该 Release 下未找到所选 .jar 或 .zip 资产。",
    ambiguous_asset: "该 Release 包含多个 .jar 或 .zip 资产，请明确指定其中一个。",
    preflight_failed: "插件包未通过契约或安全预检，请根据下方明细修正。",
    submission_rate_limited: "您当前待审核的提交 PR 数量已达上限，请等待现有 PR 处理完成。",
    github_oauth_config_missing: "服务端尚未配置 GitHub OAuth 凭证。",
    github_app_config_missing: "服务端尚未配置提交机器人 GitHub App 凭证。",
    github_api_error: "GitHub API 调用失败，请稍后重试。",
    untrusted_download_host: "Release 下载重定向到了不受信任的主机。",
    redirect_limit_exceeded: "Release 资产下载重定向次数超出安全限制。",
    artifact_size_invalid: "插件资产大小超出允许范围（.jar <= 100 MiB，Python .zip <= 32 MiB）。",
    artifact_hash_conflict:
      "该版本的托管 Release 已存在且文件内容不同，请先在 plugin.json 中升级版本号后再提交。",
    tag_resolution_failed: "无法解析该 Release Tag 对应的 40 位提交 SHA。",
    unsupported_rar_archive:
      "RAR 属于私有压缩格式；请直接上传编译好的 .jar、改压为 .zip，或解压后直接拖入整个插件文件夹！",
    unsupported_7z_archive: "暂不支持 7z 压缩格式；请直接上传 .jar、.zip 或解压后的插件文件夹。",
    unsupported_tar_gz_archive:
      "暂不支持 tar.gz 压缩格式；请直接上传 .jar、.zip 或解压后的插件文件夹。",
    empty_package: "上传的文件或文件夹为空，未找到有效插件文件。",
    package_too_large:
      "上传的插件包超出允许上限（Java .jar <= 100 MiB；Python .zip <= 32 MiB 压缩、128 MiB 解压、2,048 个条目、64 KiB plugin.json）。",
    invalid_archive_format: "上传的文件不是有效的 .jar 或 .zip 压缩归档。",
    ambiguous_nested_jars:
      "压缩包或文件夹内检测到多个插件 .jar 文件，请仅选择您需要提交的那一个 .jar 文件。",
    uncompiled_java_source:
      "检测到未编译的 .java 源码工程（缺少 .class 字节码与构建清单）。请先运行 ./gradlew build（Windows 下运行 gradlew.bat build），然后上传 build/libs/ 目录下的 .jar 文件。",
    python_script_not_standalone_plugin:
      "检测到脚本文件但缺少独立插件清单 META-INF/turboism/plugin.json。",
    missing_plugin_descriptor: "在上传的包或文件夹中未找到必需的 META-INF/turboism/plugin.json。",
    unsafe_entry_path: "压缩包或文件夹中包含不安全的相对路径条目。",
    invalid_chunk_upload: "分片上传参数无效或超出分片大小上限。",
    invalid_chunked_upload: "分片上传清单格式无效。",
    invalid_chunk_receipt: "分片上传凭据已过期或校验失败，请重新点击预检上传。",
    chunk_integrity_failed: "分片传输 SHA-256 完整性校验不一致，请重试。",
    slug_collision: "该目录路由 Slug 已被其他作者占用，请更换一个不冲突的 Slug。",
    invalid_visibility_request: "可见性修改请求参数无效。",
    invalid_metadata_request:
      "插件基本信息修改请求无效，请检查展示昵称、HTTPS 链接、分类、标签与多语言简介格式。",
    catalog_signing_not_configured: "当前服务器尚未配置目录签名密钥，暂无法即时保存插件元数据。",
    plugin_not_found: "在目录归属清单中未找到该插件。",
    not_plugin_owner: "您不是该插件的认领所有者，无权调整其可见性。",
    unknown: "处理请求时发生未知错误，请稍后重试。",
  },
  ja: {
    unauthorized: "認証が必要かセッションの有効期限が切れています。再度サインインしてください。",
    csrf_origin_mismatch: "同一オリジン検証に失敗しました。ページを再読み込みしてください。",
    invalid_repository:
      "リポジトリ形式が無効です。owner/repo または https://github.com/owner/repo を指定してください。",
    invalid_release_tag: "対象リリースタグを選択してください。",
    invalid_preview_overrides:
      "カスタム表示名（公式ブランドの詐称禁止）、HTTPS URL、またはサマリー上書きを確認してください。",
    publisher_verification_failed: "このリポジトリに対する公開権限を確認できませんでした。",
    release_not_found: "該当タグの非ドラフトリリースが見つかりませんでした。",
    asset_not_found: "選択された .jar または .zip アセットが見つかりませんでした。",
    ambiguous_asset:
      "複数の .jar または .zip アセットが存在します。1 つを明示的に選択してください。",
    preflight_failed:
      "プラグインパッケージが事前検査の契約またはセキュリティ要件を満たしていません。",
    submission_rate_limited: "オープン中の提出 PR 数が上限に達しています。",
    github_oauth_config_missing: "サーバーに GitHub OAuth 認証情報が設定されていません。",
    github_app_config_missing: "サーバーに提出ボット用 GitHub App が設定されていません。",
    github_api_error: "GitHub API リクエストに失敗しました。しばらくしてから再試行してください。",
    untrusted_download_host: "ダウンロードリダイレクト先が信頼されたホストではありません。",
    redirect_limit_exceeded: "ダウンロードのリダイレクト回数が上限を超えました。",
    artifact_size_invalid:
      "アセットサイズが許可範囲外です（.jar は 100 MiB 以下、Python .zip は 32 MiB 以下）。",
    artifact_hash_conflict:
      "同じバージョンのホスティング済みリリースが異なる内容で既に存在します。plugin.json のバージョンを上げてください。",
    tag_resolution_failed: "リリースタグの 40 文字コミット SHA を解決できませんでした。",
    unsupported_rar_archive:
      "RAR は独自圧縮形式のためサポートされていません。ビルド済み .jar、.zip ファイル、または解凍したフォルダを直接アップロードしてください。",
    unsupported_7z_archive:
      "7z 形式はサポートされていません。.jar、.zip、または解凍済みフォルダをアップロードしてください。",
    unsupported_tar_gz_archive:
      "tar.gz 形式はサポートされていません。.jar、.zip、または解凍済みフォルダをアップロードしてください。",
    empty_package: "アップロードされたパッケージに有効なファイルがありません。",
    package_too_large:
      "アップロードされたパッケージが上限を超えています（Java .jar は 100 MiB 以下、Python .zip は圧縮 32 MiB・展開後 128 MiB・2,048 エントリ・plugin.json 64 KiB 以下）。",
    invalid_archive_format: "有効な .jar または .zip アーカイブではありません。",
    ambiguous_nested_jars:
      "複数のプラグイン .jar が検出されました。提出する .jar ファイル 1 つだけを選択してください。",
    uncompiled_java_source:
      "未コンパイルの .java ソースが含まれています。先に ./gradlew build（Windows は gradlew.bat build）を実行し、build/libs/ 内の .jar をアップロードしてください。",
    python_script_not_standalone_plugin:
      "META-INF/turboism/plugin.json を持たないスクリプトファイルが検出されました。",
    missing_plugin_descriptor:
      "パッケージ内に必須の META-INF/turboism/plugin.json が見つかりません。",
    unsafe_entry_path: "アーカイブまたはフォルダ内に安全でない相対パスが含まれています。",
    invalid_chunk_upload: "分割アップロードのパラメータが無効です。",
    invalid_chunked_upload: "分割アップロードのマニフェストが無効です。",
    invalid_chunk_receipt:
      "分割アップロードのトークンの有効期限が切れました。再度検証を実行してください。",
    chunk_integrity_failed:
      "チャンク転送中の SHA-256 整合性チェックに失敗しました。再試行してください。",
    slug_collision:
      "このディレクトリスラッグは既に他の作成者に使用されています。別のスラッグを指定してください。",
    invalid_visibility_request: "公開設定のリクエスト内容が無効です。",
    invalid_metadata_request:
      "プラグイン基本情報の更新リクエストが無効です。表示名、HTTPS URL、カテゴリ、タグ、紹介文を確認してください。",
    catalog_signing_not_configured:
      "サーバーにカタログ署名鍵が設定されていないため、即時更新できません。",
    plugin_not_found: "対象のプラグインがディレクトリに見つかりませんでした。",
    not_plugin_owner: "このプラグインの公開設定を変更する権限がありません。",
    unknown: "リクエストの処理中に予期しないエラーが発生しました。",
  },
};

/** Returns the localized submission error code dictionary for the active language. */
export function getSubmissionErrors(language: Language): SubmissionErrorsCopy {
  return submissionErrorsCopy[language];
}
