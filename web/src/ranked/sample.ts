/**
 * Five made-up questions, for tests, for `npm run dev` without the private lists, and as the first round anybody can play
 * before a real one is finished. Never plan them as a real day: everybody can read them here.
 */
import { readList, type Question } from "./lists";

const FILES: Record<string, string> = {
  "s1-month": `
question: Name a month of the year
building: MSC MacEwan Student Centre
counts: the twelve months, in any language.
gems: February
ai picks: September

[first thought]
January = jan = janvier = enero = januar
December = dec = décembre = diciembre
[common]
July = juillet = julio
August = aug = août = agosto
March = mar = mars = marzo
May = mai = mayo
[less common]
April = apr = avril = abril
June = juin = junio
October = oct = octobre = octubre
[rare]
September = sept = septembre
November = nov = novembre = noviembre
February = feb = février = febrero
[not right]
Easter
Spring = summer = autumn = winter
`,
  "s2-picnic": `
question: Name something you pack for a picnic
building: GR Grounds
counts: food, drinks and things that people really take along to eat outside.
doubt: anything that fits into a basket counts.
drop: some, picnic, fresh
gems: thermos of soup; wasp trap
ai picks: corkscrew; cloth napkins; wet wipes; pickles

[first thought]
sandwiches = sandwich = sub = panini
blanket = picnic blanket = rug = mat
[common]
fruit = apples = strawberries = grapes = watermelon
juice = lemonade = iced tea
water = water bottle = bottle of water
chips = crisps = nachos
cookies = cookie = biscuits
basket = hamper
[less common]
cheese = brie = cheddar
salad = potato salad = pasta salad
plates = paper plates = plate
cutlery = forks = knives = spoons
cooler = ice pack = ice
sunscreen = sun cream
speaker = music
frisbee = ball
bread = baguette = buns
[rare]
corkscrew = bottle opener
cloth napkins = napkins = serviettes
wet wipes = wipes
pickles = olives
bug spray = mosquito spray
folding chair = camping chair
garbage bag = trash bag
thermos of soup = soup = thermos
wasp trap
umbrella
hummus = dip
playing cards = cards
[general word]
food = lunch = snacks
drinks = something to drink
[not right]
picnic table = table
ants = wasps
`,
  "s3-family": `
question: Name somebody in a family
building: SS Social Sciences
counts: any word for a relative, in any language.
drop: my, your
gems: godmother; twin
ai picks: great-uncle; stepbrother; second cousin

[first thought]
mother = mom = mum = mama = mère = madre = ammi
father = dad = papa = père = padre = abbu
[common]
brother = bro = frère = hermano = bhai
sister = sis = sœur = soeur = hermana = didi
grandmother = grandma = granny = nana = abuela = oma
grandfather = grandpa = granddad = abuelo = opa
[less common]
aunt = auntie = aunty = tante = tía
uncle = oncle = tío
cousin
son
daughter
baby = child = kid
[rare]
niece
nephew
great-uncle = great uncle
stepbrother = step brother
second cousin
godmother
twin = twins
mother-in-law = mother in law
wife
husband
great-grandmother = great grandma
[general word]
parent = parents
[not right]
friend = best friend
neighbour = neighbor
`,
  "s4-beach": `
question: Name something you find on a beach
building: ES Earth Sciences
counts: anything that really lies, lives or stands on a beach, by a lake or the sea.
gems: message in a bottle; lost flip-flop
ai picks: sea glass; driftwood; mermaid's purse; tide pool

[first thought]
sand = sable = arena
shells = shell = seashells = sea shell
[common]
water = waves = sea = ocean
crab = crabs
towels = towel
people = swimmers = tourists
rocks = pebbles = stones
seagull = gull = seagulls = birds
[less common]
umbrella = parasol = beach umbrella
sandcastle = sand castle
seaweed = kelp = algae
lifeguard = life guard
volleyball = volleyball net = ball
starfish = sea star
palm trees = palm tree = palms
boats = boat = canoe = surfboard
[rare]
driftwood = drift wood
sea glass
message in a bottle = bottle post
lost flip-flop = flip flops = sandals
mermaid's purse
tide pool
jellyfish
cigarette butts = garbage = trash = plastic
bucket = spade = shovel = pail
turtle = sea turtle
metal detector
ice cream stand = ice cream
[not right]
snowman
moose
`,
  "s5-paper": `
question: Name something made of paper
building: AB Arts Building and Parkade
counts: anything that is mostly paper or cardboard.
drop: paper
gems: origami crane; fortune in a cookie
ai picks: papier-mâché; lampshade; wasp nest; sewing pattern

[first thought]
book = books = livre = libro
notebook = scribbler = notepad = journal
[common]
newspaper = magazine = news paper
envelope = letter = envelopes
box = cardboard box = boxes
bag = grocery bag
toilet paper = tissue = kleenex = paper towel
money = banknote = bill = cash
[less common]
poster = map = maps
ticket = receipt
cup = coffee cup
plane = airplane = aeroplane
card = birthday card = postcard = cards
calendar = planner
straw
[rare]
origami crane = origami = paper crane
papier-mâché = papier mache
lampshade = lantern = paper lantern
wasp nest = wasps nest
sewing pattern
fortune in a cookie = fortune
kite
confetti
filter = coffee filter
sticker = label
wallpaper
[not right]
tree = trees = wood
pencil = pen
`,
};

// Marked as pure, so that a page which never uses it does not carry it.
export const SAMPLE: Question[] = /* @__PURE__ */ (() => Object.entries(FILES).map(([list, file]) => readList(list, file)))();
