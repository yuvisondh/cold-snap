#!/bin/sh
# Rebuilds the two subset fonts from the full files on github.com/google/fonts (ofl/overpass, ofl/sofiasansextracondensed).
#   sh web/src/ui/fonts/build.sh <Overpass.ttf> <SofiaSansExtraCondensed.ttf>
set -e
here=$(dirname "$0")
run="uv run -q --python 3.13 --with fonttools --with brotli"
work=$(mktemp -d)
$run fonttools varLib.instancer "$1" wght=400:800 -o "$work/text.ttf"
$run fonttools varLib.instancer "$2" wght=850 -o "$work/board.ttf"
$run pyftsubset "$work/text.ttf" --unicodes="U+20-7E,U+A0,U+A9,U+B0,U+B7,U+D7,U+E9,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2026,U+2192,U+2212" \
  --layout-features="kern,liga,tnum,ccmp,locl,mark" --flavor=woff2 --output-file="$here/overpass.woff2"
$run pyftsubset "$work/board.ttf" --unicodes="U+20-7E,U+B0,U+D7,U+2212" \
  --layout-features="kern,tnum" --flavor=woff2 --output-file="$here/sofia-sans-extra-condensed.woff2"
rm -r "$work"
