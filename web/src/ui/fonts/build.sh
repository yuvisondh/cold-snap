#!/bin/sh
# Rebuilds the two fonts of the page from the full files on github.com/google/fonts (ofl/barlowcondensed, ofl/figtree).
#   sh web/src/ui/fonts/build.sh <BarlowCondensed-ExtraBold.ttf> <Figtree[wght].ttf>
# Each comes in two files. The first has what English and French need. The second has the other Latin letters, for names and
# answers in other languages, and the browser asks for it only when such a letter is on the page (unicode-range in look.css).
set -e
here=$(dirname "$0")
run="uv run -q --python 3.13 --with fonttools --with brotli"
work=$(mktemp -d)
first="U+20-7E,U+A0-FF,U+152-153,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2026,U+2192,U+2212"
more="U+100-151,U+154-24F,U+2BC,U+300-36F,U+1E00-1EFF,U+20A0-20BF"
cut() { $run pyftsubset "$1" --unicodes="$2" --layout-features="kern,liga,tnum,ccmp,locl,mark,mkmk" --flavor=woff2 --output-file="$here/$3.woff2"; }
$run fonttools varLib.instancer "$2" wght=500:800 -o "$work/text.ttf"
cut "$1" "$first" barlow-condensed
cut "$1" "$more" barlow-condensed-more
cut "$work/text.ttf" "$first" figtree
cut "$work/text.ttf" "$more" figtree-more
rm -r "$work"
