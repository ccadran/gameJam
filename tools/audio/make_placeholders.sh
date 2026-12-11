#!/usr/bin/env bash
# Generates the placeholder sounds listed in src/Audio/sounds.ts into public/sounds/.
# Real sounds replace these files under the same names. Run from the repo root:
#   bash tools/audio/make_placeholders.sh
set -euo pipefail

OUT="public/sounds"
RATE=44100

render() {
  local file="$1" duration="$2" expr="$3" filter="${4:-anull}"
  mkdir -p "$OUT/$(dirname "$file")"
  ffmpeg -loglevel error -y \
    -f lavfi -i "aevalsrc='${expr}':s=${RATE}:d=${duration}" \
    -af "${filter}" -ac 1 -c:a libvorbis -q:a 3 "$OUT/$file"
}

noise="(random(0)*2-1)"

for i in 1 2 3; do
  f=$((50 + i * 10))
  toe="0.0$((7 + i * 2))"
  # Heel then toe on a wooden floor, in a small room
  render "nanny/step_0$i.ogg" 0.5 \
    "0.8*sin(2*PI*$f*t)*exp(-t*35)+0.6*$noise*exp(-t*70)+gte(t,$toe)*0.35*$noise*exp(-(t-$toe)*90)+gte(t,0.12)*0.05*sin(2*PI*(260-40*t)*t)*exp(-(t-0.12)*12)*eq($i,2)" \
    "highpass=f=40,lowpass=f=1600,aecho=0.8:0.4:35|60:0.25|0.12,volume=8dB"
  f=$((180 + i * 20))
  render "doll/step_0$i.ogg" 0.12 "0.4*sin(2*PI*$f*t)*exp(-t*50)+0.1*$noise*exp(-t*60)"
done

render nanny/scream.ogg 2.5 "0.6*sin(2*PI*(600+300*sin(2*PI*6*t))*t)*min(1,t*4)*min(1,(2.5-t)*2)"
render nanny/scream_cue.ogg 0.6 "0.4*sin(2*PI*880*t)*lt(mod(t,0.3),0.12)"
note="(4*eq(floor(mod(t*2,8)),1)+7*eq(floor(mod(t*2,8)),2)+4*eq(floor(mod(t*2,8)),3)+2*eq(floor(mod(t*2,8)),4)-1*eq(floor(mod(t*2,8)),6)-5*eq(floor(mod(t*2,8)),7))"
render nanny/sing.ogg 4 "0.35*sin(2*PI*330*pow(2,$note/12)*t)*sin(PI*mod(t*2,1))"

render ambience/house.ogg 8 "0.4*$noise" "lowpass=f=400"
render ambience/cellar.ogg 8 "0.15*sin(2*PI*55*t)+0.1*$noise" "lowpass=f=300"
render ambience/fireplace.ogg 6 "0.08*$noise+0.6*(random(1)*2-1)*gt(random(2),0.9993)" "lowpass=f=3000"
render ambience/radio.ogg 6 "0.3*$noise*(0.6+0.4*sin(2*PI*0.5*t))" "bandpass=f=1000:width_type=h:w=600"
render ambience/title.ogg 8 "0.12*sin(2*PI*110*t)*(0.7+0.3*sin(2*PI*0.25*t))+0.08*sin(2*PI*165*t)"

render doll/breathing.ogg 4 "0.5*$noise*pow(abs(sin(PI*0.5*t)),2)" "lowpass=f=1500"
render doll/gasp.ogg 1.2 "0.8*$noise*sin(PI*t/1.2)" "bandpass=f=1200:width_type=h:w=800"
render doll/heartbeat.ogg 1 "0.9*sin(2*PI*50*t)*(exp(-20*mod(t,1))+0.7*exp(-20*mod(t+0.75,1)))"
render doll/anxious_thoughts.ogg 2 "0.6*$noise*(0.5+0.5*sin(2*PI*7*t))*sin(PI*t/2)" "bandpass=f=3000:width_type=h:w=1500"
render doll/madness_scream.ogg 2.5 "0.7*sin(2*PI*(900+200*sin(2*PI*9*t))*t)*min(1,t*8)*exp(-t*0.6)"
render doll/tinnitus_onset.ogg 3 "0.5*sin(2*PI*4000*t)*exp(-t*0.8)"
render doll/tinnitus_loop.ogg 2 "0.2*sin(2*PI*4000*t)"

render items/key_pickup.ogg 0.4 "0.4*sin(2*PI*1760*t)*exp(-t*12)+0.3*sin(2*PI*2637*t)*exp(-t*15)"
render items/padlock.ogg 0.5 "0.5*$noise*exp(-t*30)+0.4*sin(2*PI*1200*t)*exp(-mod(t,0.15)*40)"

render doors/open.ogg 1.2 "0.4*sin(2*PI*300*t)*gt(sin(2*PI*(25+10*t)*t),0.7)*sin(PI*t/1.2)"
render doors/close.ogg 0.6 "0.9*sin(2*PI*60*t)*exp(-t*12)+0.4*$noise*exp(-t*30)"
render doors/unlock.ogg 0.4 "0.6*$noise*(exp(-t*80)+exp(-abs(t-0.18)*80))"
render doors/locked.ogg 0.6 "0.5*$noise*exp(-mod(t,0.12)*50)*lt(t,0.5)"

render game/capture.ogg 2 "0.9*sin(2*PI*45*t)*exp(-t*2)+0.5*$noise*exp(-t*4)"
render game/wake_up.ogg 1.5 "0.5*$noise*sin(PI*t/1.5)" "bandpass=f=900:width_type=h:w=600"
render game/victory.ogg 3 "0.3*(sin(2*PI*523*t)+sin(2*PI*659*t)+sin(2*PI*784*t))*exp(-t*0.8)"

echo "Placeholders written to $OUT"
