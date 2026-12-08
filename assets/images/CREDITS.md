# Image credits

Property and interior photographs are from [Pexels](https://www.pexels.com/)
and used under the [Pexels licence](https://www.pexels.com/license/) (free to
use, no attribution required; credited here as a courtesy). They were cropped
and compressed for EstateOS. They illustrate fictional demonstration
properties. They do not show the real buildings at those Ghanaian addresses.

| File | Pexels photo |
|---|---|
| properties/cantonments-court.jpg | https://www.pexels.com/photo/9962905/ |
| properties/oxford-street-plaza.jpg | https://www.pexels.com/photo/1422408/ |
| properties/east-legon-residence.jpg | https://www.pexels.com/photo/13752348/ |
| properties/airport-residential-villa.jpg | https://www.pexels.com/photo/40808285/ |
| properties/ahodwo-gardens.jpg | https://www.pexels.com/photo/29007345/ |
| properties/harbour-view-house.jpg | https://www.pexels.com/photo/35707768/ |
| properties/community-25-homes.jpg | https://www.pexels.com/photo/7031594/ |
| properties/abura-student-hostel.jpg | https://www.pexels.com/photo/19637640/ |
| interiors/bedroom-bright.jpg | https://www.pexels.com/photo/15667603/ |
| interiors/bedroom-warm.jpg | https://www.pexels.com/photo/18738881/ |
| interiors/living-grey.jpg | https://www.pexels.com/photo/6527037/ |
| interiors/living-studio.jpg | https://www.pexels.com/photo/4208390/ |
| interiors/living-luxury.jpg | https://www.pexels.com/photo/7534561/ |
| interiors/room-plain.jpg | https://www.pexels.com/photo/8092165/ |
| interiors/office-open.jpg | https://www.pexels.com/photo/2505120/ |
| interiors/office-desks.jpg | https://www.pexels.com/photo/5483233/ |

## Client photographs: G29 Property Consults

`clients/g29/` holds the photographs and logo from G29 Property Consults
Limited's own listings (g29.vercel.app), resized for EstateOS. Each
listing's full gallery is in `clients/g29/<slug>/gallery/`, copied by
`scripts/import-g29.mjs`. They show the
client's real properties and belong to the client. They are here for the
client's own EstateOS workspace only. Confirm usage rights with the client before
reusing them anywhere else. Three listings with no
photo of their own (Imperial Grove, Capella, The Rye) use Pexels stock images instead,
marked as stock in the data (`imageIsStock`).

The images are stored in the project because the Content Security Policy
(`img-src 'self' data: blob:`) does not allow hotlinked images.
`assets/images/property-*.svg` are the Phase 1 illustrations and are no longer
used.
