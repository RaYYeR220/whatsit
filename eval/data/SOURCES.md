# Data sources

All source files are treated as data: they are parsed, never executed.

## MAPPD-12K and ParAlg outputs (CC BY 4.0)

- `raw/mappd/S2_MAPPD12K.csv`: verbatim copy of supplement S2, the MAPPD-12K dataset. It holds 11,999 picture-naming errors by 296 people with aphasia on the 175 Philadelphia Naming Test targets, with human paraphasia codes, orthographic transcriptions of real-word errors and IPA transcriptions.
- `raw/paralg_s3/S3_JSLHR-22-00255Casilio.csv`: supplement S3, downloaded from <https://ndownloader.figshare.com/files/39242756>. It holds the ParAlg outputs (phonemic-only and orthographic-lexical) next to the human codes. We use it only to report ParAlg's agreement, as context.

Cite both:

> Casilio, M., Fergadiotis, G., Salem, A., Gale, R. C., McKinney-Bock, K., & Bedrick, S. (2023). ParAlg: A Paraphasia Algorithm for Multinomial Classification of Picture Naming Errors. *Journal of Speech, Language, and Hearing Research*. https://doi.org/10.1044/2022_JSLHR-22-00255

> Casilio, M., Fergadiotis, G., Salem, A., Gale, R. C., McKinney-Bock, K., & Bedrick, S. (2023). *ParAlg: A paraphasia algorithm (Casilio et al., 2023)* [Data set]. ASHA journals. https://doi.org/10.23641/asha.22087763.v1

License: [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Changes we made: we sampled rows, respelled IPA as letters for non-word productions, and mapped the codes to our labels (see `config.ts`). The copied files themselves are unchanged.

## McRae et al. (2005) semantic feature norms (non-commercial use, citation required)

- `raw/mcrae/object_features.tsv`: every feature listed for the 22 household objects we test and the 4 dev objects. Only the columns Concept, Feature, WB_Label, BR_Label, Prod_Freq and CPF are kept.
- `raw/mcrae/negative_pool.tsv`: candidate wrong features drawn from concepts that are dissimilar to each object (McRae cosine ≤ 0.02, feature in ≤ 3 concepts), up to 30 per object per petal, with the same columns plus the cosine. `extract.ts` builds it from the full norms.

Cite both, as the authors' terms of use require:

> McRae, K., Cree, G. S., Seidenberg, M. S., & McNorgan, C. (2005). Semantic feature production norms for a large set of living and nonliving things. *Behavior Research Methods, 37*(4), 547–559. https://doi.org/10.3758/BF03192726

> McRae, K., Cree, G. S., Seidenberg, M. S., & McNorgan, C. (2005). *McRae-BRM-InPress* (CONCS_FEATS_concstats_brm.txt, cos_matrix_brm_IFR_*.txt). Psychonomic Society Web Archive.

Terms of use, from the archive's `ReadMe_Terms_of_Use.txt`: the authors allow non-commercial use of the materials by other researchers or educators. Any publication or presentation that uses them must cite both the originating article and the web materials. The subset here is included only for this non-commercial evaluation. Do not reuse it commercially without the authors' permission.

## Rebuilding

```bash
npx tsx data/extract.ts --src <folder holding S2_MAPPD12K.csv and mcrae/McRae-BRM-InPress/>   # refresh raw/ from the originals
npx tsx data/build.ts                                                                       # raw/ -> *.jsonl (seeded, deterministic)
```
