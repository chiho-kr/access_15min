# GitHub Desktop으로 올리기

1. GitHub Desktop에서 팀 저장소 `chiho-kr/access_15min`을 선택합니다.
2. Fetch origin을 누르고, Pull origin이 나타나면 먼저 최신 내용을 받습니다.
3. Repository → Show in Finder로 저장소 폴더를 엽니다.
4. 이 배포 폴더 안의 index.html, css, js, data, vendor 등 전체 내용을 팀에서 정한 사이트 폴더에 복사합니다. 동일한 파일은 교체합니다. ZIP 자체를 저장소에 올리지 않습니다.
5. GitHub Desktop에서 변경 파일을 확인하고 Summary에 변경 내용을 적은 뒤 Commit to 현재 브랜치를 누릅니다.
6. Push origin을 누릅니다. 팀이 PR 방식을 쓰면 작업 브랜치에서 PR을 생성합니다.

저장소 루트가 사이트 게시 위치라면 index.html도 저장소 루트에 있어야 합니다. 기존 팀 파일이 있는 경우 사이트와 관계없는 파일은 지우지 않습니다. .nojekyll도 함께 복사합니다.

이번 배포에는 2026-12-12 보건기관·치과 검색 확대와 전국 단지별 보행거리 재계산 결과가 포함되어 있습니다. 이 파일 묶음은 정적 사이트이므로 GitHub Pages에서 별도 로컬 서버 없이 열 수 있습니다. 실제 공개 주소는 팀 저장소의 Pages 설정에 따릅니다.
