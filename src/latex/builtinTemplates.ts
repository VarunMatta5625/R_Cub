// Ready-made LaTeX blocks for the template picker. User templates are stored separately (see templates.ts).

export interface Template {
  id: string;
  name: string;
  group: string;
  /** Text after the opening `|||`: "tikz" for figures, empty for equations and text. */
  info: string;
  body: string;
}

const t = (group: string, name: string, info: string, body: string): Template => ({
  id: "builtin:" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name,
  group,
  info,
  body,
});

export const BUILTIN_TEMPLATES: Template[] = [
  t("Equations", "Quadratic formula", "", String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`),
  t("Equations", "Aligned equations", "", String.raw`\begin{aligned}
  f(x) &= (x+1)^2 \\
       &= x^2 + 2x + 1
\end{aligned}`),
  t("Equations", "Piecewise function", "", String.raw`f(x) = \begin{cases}
  x^2 & \text{if } x \ge 0 \\
  -x  & \text{if } x < 0
\end{cases}`),
  t("Equations", "Matrix", "", String.raw`A = \begin{pmatrix}
  a_{11} & a_{12} & a_{13} \\
  a_{21} & a_{22} & a_{23} \\
  a_{31} & a_{32} & a_{33}
\end{pmatrix}`),
  t("Equations", "Taylor series", "", String.raw`f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}\,(x-a)^n`),
  t("Equations", "Maxwell's equations", "", String.raw`\begin{aligned}
  \nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} &
  \nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t} \\
  \nabla \cdot \mathbf{B} &= 0 &
  \nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}`),
  t("Equations", "Chemical reaction", "", String.raw`\ce{2H2 + O2 -> 2H2O}`),
  t("Plots", "Function plot", "tikz", String.raw`\begin{tikzpicture}
  \begin{axis}[xlabel=$x$, ylabel=$y$, grid=major, width=8cm, height=5cm]
    \addplot[red, thick, domain=-3:3, samples=80] {x^2 - 2};
  \end{axis}
\end{tikzpicture}`),
  t("Plots", "Two curves with legend", "tikz", String.raw`\begin{tikzpicture}
  \begin{axis}[xlabel=$x$, legend pos=north west, width=8cm, height=5cm, domain=0:6.28, samples=100]
    \addplot[blue, thick] {sin(deg(x))};
    \addplot[red, thick, dashed] {cos(deg(x))};
    \legend{$\sin x$, $\cos x$}
  \end{axis}
\end{tikzpicture}`),
  t("Plots", "Bar chart", "tikz", String.raw`\begin{tikzpicture}
  \begin{axis}[ybar, symbolic x coords={Mon,Tue,Wed,Thu,Fri}, xtick=data, ylabel=Hours, width=8cm, height=5cm]
    \addplot coordinates {(Mon,3) (Tue,5) (Wed,2) (Thu,6) (Fri,4)};
  \end{axis}
\end{tikzpicture}`),
  t("Plots", "Data points with fit", "tikz", String.raw`\begin{tikzpicture}
  \begin{axis}[xlabel=$t$, ylabel=$v$, legend pos=north west, width=8cm, height=5cm]
    \addplot[only marks, mark=*, blue] coordinates {(0,0.1) (1,1.2) (2,3.9) (3,9.2) (4,15.8)};
    \addplot[red, thick, domain=0:4] {x^2};
    \legend{data, fit}
  \end{axis}
\end{tikzpicture}`),
  t("Plots", "3D surface", "tikz", String.raw`\begin{tikzpicture}
  \begin{axis}[xlabel=$x$, ylabel=$y$, zlabel=$z$, width=8cm]
    \addplot3[surf, domain=-2:2, samples=18] {exp(-x^2 - y^2)};
  \end{axis}
\end{tikzpicture}`),
  t("Geometry", "Axes with vectors", "tikz", String.raw`\begin{tikzpicture}
  \draw[->] (-0.5,0) -- (4,0) node[right] {$x$};
  \draw[->] (0,-0.5) -- (0,3) node[above] {$y$};
  \draw[->, thick, blue] (0,0) -- (3,2) node[above right] {$\vec v$};
  \draw[->, thick, red] (0,0) -- (1,2.5) node[above] {$\vec w$};
\end{tikzpicture}`),
  t("Geometry", "Unit circle", "tikz", String.raw`\begin{tikzpicture}[scale=2]
  \draw[->] (-1.3,0) -- (1.3,0) node[right] {$x$};
  \draw[->] (0,-1.3) -- (0,1.3) node[above] {$y$};
  \draw (0,0) circle (1);
  \draw[thick, blue] (0,0) -- (40:1) node[above right] {$(\cos\theta,\sin\theta)$};
  \draw[red] (40:1) -- (40:1 |- 0,0) node[below] {$\cos\theta$};
  \draw (0.3,0) arc (0:40:0.3) node[midway, right] {$\theta$};
\end{tikzpicture}`),
  t("Geometry", "Triangle with angles", "tikz", String.raw`\begin{tikzpicture}
  \coordinate (A) at (0,0);
  \coordinate (B) at (5,0);
  \coordinate (C) at (1.5,3);
  \draw[thick] (A) -- (B) -- (C) -- cycle;
  \node[below left] at (A) {$A$};
  \node[below right] at (B) {$B$};
  \node[above] at (C) {$C$};
  \draw (0.7,0) arc (0:63:0.7) node[midway, right] {$\alpha$};
\end{tikzpicture}`),
  t("Geometry", "Venn diagram", "tikz", String.raw`\begin{tikzpicture}
  \begin{scope}[fill opacity=0.4]
    \fill[blue] (0,0) circle (1.4);
    \fill[red] (1.6,0) circle (1.4);
  \end{scope}
  \draw (0,0) circle (1.4) (1.6,0) circle (1.4);
  \node at (-0.7,0) {$A$};
  \node at (2.3,0) {$B$};
  \node at (0.8,0) {$A\cap B$};
\end{tikzpicture}`),
  t("Diagrams", "Flowchart", "tikz", String.raw`\begin{tikzpicture}[node distance=1.4cm, >=Stealth,
    box/.style={draw, rounded corners, minimum width=2.4cm, minimum height=0.8cm, align=center},
    choice/.style={draw, diamond, aspect=2, align=center}]
  \node[box] (start) {Start};
  \node[box, below=of start] (work) {Do the work};
  \node[choice, below=of work] (ok) {Done?};
  \node[box, below=of ok] (end) {Finish};
  \draw[->] (start) -- (work);
  \draw[->] (work) -- (ok);
  \draw[->] (ok) -- node[right] {yes} (end);
  \draw[->] (ok.east) -- ++(1.5,0) |- node[near start, right] {no} (work.east);
\end{tikzpicture}`),
  t("Diagrams", "Binary tree", "tikz", String.raw`\begin{tikzpicture}[level distance=1.2cm, every node/.style={circle, draw, minimum size=7mm},
    level 1/.style={sibling distance=3cm}, level 2/.style={sibling distance=1.5cm}]
  \node {8}
    child {node {3} child {node {1}} child {node {6}}}
    child {node {10} child[missing] child {node {14}}};
\end{tikzpicture}`),
  t("Diagrams", "Neural network", "tikz", String.raw`\begin{tikzpicture}[x=2cm, y=1cm, every node/.style={circle, draw, minimum size=6mm}]
  \foreach \i in {1,2,3} \node (in\i) at (0,-\i) {};
  \foreach \i in {1,...,4} \node (hid\i) at (1,-\i+0.5) {};
  \foreach \i in {1,2} \node (out\i) at (2,-\i-0.5) {};
  \foreach \i in {1,2,3} \foreach \j in {1,...,4} \draw[gray] (in\i) -- (hid\j);
  \foreach \i in {1,...,4} \foreach \j in {1,2} \draw[gray] (hid\i) -- (out\j);
\end{tikzpicture}`),
  t("Diagrams", "State machine", "tikz", String.raw`\begin{tikzpicture}[->, >=Stealth, node distance=2.6cm, auto]
  \node[state, initial] (q0) {$q_0$};
  \node[state] (q1) [right of=q0] {$q_1$};
  \node[state, accepting] (q2) [right of=q1] {$q_2$};
  \path (q0) edge node {a} (q1)
        (q1) edge node {b} (q2)
             edge [loop above] node {a} ()
        (q2) edge [bend left] node {c} (q0);
\end{tikzpicture}`),
  t("Diagrams", "Commutative square", "tikz", String.raw`\begin{tikzcd}
  A \arrow[r, "f"] \arrow[d, "g"'] & B \arrow[d, "h"] \\
  C \arrow[r, "k"'] & D
\end{tikzcd}`),
  t("Diagrams", "Short exact sequence", "tikz", String.raw`\begin{tikzcd}
  0 \arrow[r] & A \arrow[r, "f"] & B \arrow[r, "g"] & C \arrow[r] & 0
\end{tikzcd}`),
  t("Circuits", "RC circuit", "tikz", String.raw`\begin{circuitikz}
  \draw (0,0) to[V=$V_s$] (0,3) to[R=$R$] (3,3) to[C=$C$] (3,0) -- (0,0);
\end{circuitikz}`),
  t("Circuits", "Voltage divider", "tikz", String.raw`\begin{circuitikz}
  \draw (0,3) to[R=$R_1$] (0,1.5) to[R=$R_2$] (0,0) node[ground] {};
  \draw (0,3) to[short, -o] (-1,3) node[left] {$V_{in}$};
  \draw (0,1.5) to[short, -o] (1.5,1.5) node[right] {$V_{out}$};
\end{circuitikz}`),
  t("Circuits", "Op-amp inverting amplifier", "tikz", String.raw`\begin{circuitikz}
  \draw (0,0) node[op amp] (opamp) {};
  \draw (opamp.-) to[short] ++(-0.5,0) coordinate (n) to[R=$R_1$] ++(-2,0) node[left] {$V_{in}$};
  \draw (n) to[short] ++(0,1.2) to[R=$R_f$] ++(3.5,0) |- (opamp.out);
  \draw (opamp.+) to[short] ++(-0.5,0) node[ground] {};
  \draw (opamp.out) to[short, -o] ++(1,0) node[right] {$V_{out}$};
\end{circuitikz}`),
  t("Chemistry", "Benzene", "tikz", String.raw`\chemfig{*6(=-=-=-)}`),
  t("Chemistry", "Ethanol", "tikz", String.raw`\chemfig{H-C(-[2]H)(-[6]H)-C(-[2]H)(-[6]H)-O-H}`),
  t("Chemistry", "Acetic acid", "tikz", String.raw`\chemfig{H_3C-C(=[1]O)-[:-30]OH}`),
  t("Text", "Theorem and proof", "", String.raw`\textbf{Theorem.} Every bounded monotone sequence converges.

\textit{Proof.} Let $(a_n)$ be increasing and bounded above, and let $s=\sup a_n$. For $\varepsilon>0$ there is $N$ with $a_N > s-\varepsilon$, so $|a_n - s| < \varepsilon$ for all $n \ge N$. \hfill $\blacksquare$`),
  t("Text", "Table", "", String.raw`\begin{tabular}{|l|c|r|}
  \hline
  Name & Qty & Price \\ \hline
  Apples & 3 & 1.20 \\
  Pears  & 2 & 0.90 \\ \hline
\end{tabular}`),
];
