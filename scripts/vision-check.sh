#!/bin/zsh
# Run peekpaw-vision over testdata/photos; print one line per photo and write testdata/out/index.html.
set -eu
cd "$(dirname "$0")/.."
bin=src-tauri/binaries/peekpaw-vision-aarch64-apple-darwin
out=testdata/out
rm -rf $out && mkdir -p $out
html="<style>body{font:13px system-ui;background:#E9EEF2}figure{display:inline-block;margin:8px;width:220px;vertical-align:top}img{max-width:100px;max-height:100px}.c{background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/16px 16px}</style>"
for photo in testdata/photos/*; do
  name=${photo:t:r}
  result=$($bin $photo $out/$name)
  print -r -- "$name  $result"
  cut=""; [[ -f $out/$name/cutout.png ]] && cut="<img class=c src=$name/cutout.png>"
  html+="<figure><img src=../photos/${photo:t}> $cut<figcaption><b>$name</b><br>$result</figcaption></figure>"
done
print -r -- $html > $out/index.html
