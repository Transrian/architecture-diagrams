# Chapter 7.3 — How a cell hears insulin

*Study text for a first-year physiology course. The pathway is simplified: only the main relays of
the textbook model are described.*

## The signal arrives

After a meal, the pancreas releases **insulin** into the blood. Muscle and fat cells respond within
minutes by taking up glucose and storing it. Insulin itself never enters the cell: it stays in the
**extracellular space** and binds the **insulin receptor** (IR), a receptor tyrosine kinase embedded
in the **plasma membrane**. Binding activates the receptor: its two intracellular kinase domains
phosphorylate each other on tyrosine residues (autophosphorylation).

The activated receptor then phosphorylates its main substrate, **insulin receptor substrate 1**
(IRS-1), on several tyrosines. IRS-1 is a docking protein in the **cytoplasm**: it has no enzymatic
activity of its own, but its phosphotyrosines are binding sites for signalling proteins. Other IRS
family members exist, but IRS-1 is the one that matters in muscle.

## From a protein signal to a lipid signal

The most important protein recruited by IRS-1 is **phosphatidylinositol 3-kinase** (PI3K). Once bound
to IRS-1, PI3K is activated and brought close to the inner face of the membrane, where it finds its
substrate: the membrane lipid **PIP2** (phosphatidylinositol 4,5-bisphosphate). PI3K adds a phosphate
to PIP2, which is thereby converted to **PIP3** (phosphatidylinositol 3,4,5-trisphosphate). PIP3 is
the "second messenger" of the pathway: a lipid flag in the membrane that marks where signalling
proteins should gather.

Two kinases have domains that bind PIP3: **PDK1** (phosphoinositide-dependent kinase 1) and
**Akt**, also called **protein kinase B** (PKB). PIP3 recruits both of them to the membrane, which
brings them side by side. PDK1 then phosphorylates Akt on threonine 308. For full activity Akt needs
a second phosphate, on serine 473, which is added by another kinase complex, **mTORC2**. Doubly
phosphorylated Akt detaches from the membrane and acts throughout the cytoplasm. Akt is the hub of
the pathway: most of insulin's metabolic effects go through it.

## Effect 1: glucose transporters move to the surface

At rest, the glucose transporter **GLUT4** is not at the cell surface. It is stored inside the cell
in **GLUT4 storage vesicles**. What keeps it there is a protein called **AS160** (Akt substrate of
160 kDa, also TBC1D4), which blocks the translocation of the vesicles towards the membrane.

Active Akt phosphorylates AS160 and thereby inhibits it. With the brake released, the vesicles move to
the plasma membrane and fuse with it: GLUT4 is now inserted in the membrane, and **glucose uptake**
into the cell increases tenfold or more. Note the double negative: Akt inhibits an inhibitor, so the
net effect of Akt on glucose uptake is positive.

## Effect 2: glucose is stored as glycogen

Glucose that enters the cell is partly stored as **glycogen**; the glucose taken up provides the
substrate for this storage. The enzyme that builds glycogen chains is **glycogen synthase** (GS). In
the absence of insulin, glycogen synthase is kept inactive by **glycogen synthase kinase 3**
(GSK3), which phosphorylates and inhibits it.

Akt phosphorylates GSK3 and inhibits it. Here again, inhibiting an inhibitor activates the target:
glycogen synthase becomes active and synthesizes glycogen. (Insulin also activates a phosphatase
that removes inhibitory phosphates from glycogen synthase; we leave it aside in this simplified
model.)

## Switching the signal off

A signal that cannot be stopped is dangerous. Several mechanisms limit the pathway.

- **PTEN** is a lipid phosphatase. It removes the 3-phosphate from PIP3, turning it back into PIP2.
  PTEN therefore opposes PI3K, and lowering PTEN activity amplifies insulin signalling.
- **PTP1B** (protein tyrosine phosphatase 1B) removes the activating phosphates from the insulin
  receptor and from IRS-1. It dephosphorylates both and is one of the main brakes acting at the top
  of the pathway.
- **Negative feedback through mTORC1.** Akt also activates **mTORC1**, a kinase complex that
  controls protein synthesis. mTORC1 activates the kinase **S6K1**. S6K1, in turn, phosphorylates
  IRS-1 on serine residues — not tyrosines — and this serine phosphorylation inhibits IRS-1, which
  then binds PI3K less well. The loop is closed: the stronger the signal through IRS-1, PI3K, PIP3,
  Akt and mTORC1, the more S6K1 restrains IRS-1. This feedback loop is thought to contribute to
  insulin resistance when nutrients are chronically abundant.

Do not confuse mTORC1, part of this feedback, with mTORC2, which activates Akt.

## Summary of compartments

| Compartment | Main players |
|---|---|
| Extracellular space | insulin |
| Plasma membrane | insulin receptor, PIP2, PIP3, glucose uptake through GLUT4 |
| Cytoplasm | IRS-1, PI3K, PDK1, Akt, mTORC2, AS160, GSK3, glycogen synthase, glycogen, PTEN, PTP1B, mTORC1, S6K1 |
| GLUT4 storage vesicles | GLUT4 (until translocation) |

## What this chapter does not cover

Insulin also acts through the Ras–MAPK branch (Grb2, SOS, ERK), which mostly controls cell growth,
and through the transcription factor FOXO in the liver. Glucagon and adrenaline, the hormones that
oppose insulin, act through cAMP and protein kinase A; they are described in chapter 7.4. None of
these belongs to the metabolic pathway drawn in this chapter.

## Self-test

1. Why is the effect of Akt on GLUT4 described as a "double negative"?
2. A drug blocks PTEN. Predict the effect on PIP3 levels and on glucose uptake.
3. Which kinase adds the second activating phosphate to Akt?
