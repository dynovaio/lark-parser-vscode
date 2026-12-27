/**
 * MyST AST transform plugin that removes a duplicated leading H1 heading
 * when non-heading content (such as an organization banner and CI/Marketplace badges)
 * precedes the first `# Title` in README.md.
 *
 * MyST automatically copies the first heading in a document to `frontmatter.title`
 * (rendered at the top of the page by book-theme), but only deletes the `# H1`
 * node from the body when it is the very first node in the file. When a banner
 * and badges appear on line 1, the `# H1` remains in the body and would otherwise
 * render a second time (and appear in the right-hand CONTENTS outline).
 */
const dedupLeadingH1Transform = {
  name: 'myst-dedup-leading-h1',
  doc: 'Removes the duplicated H1 heading from the document body when preceded by banners or badges.',
  stage: 'document',
  plugin: () => (tree) => {
    const removeFirstH1 = (parent) => {
      if (!parent || !Array.isArray(parent.children)) {return false;}
      for (let i = 0; i < parent.children.length; i += 1) {
        const child = parent.children[i];
        if (child.type === 'heading') {
          if (child.depth === 1) {
            parent.children.splice(i, 1);
          }
          // Stop after inspecting the very first heading in document order
          return true;
        }
        if (removeFirstH1(child)) {
          return true;
        }
      }
      return false;
    };

    removeFirstH1(tree);
  },
};

const plugin = {
  name: 'Dynova MyST Deduplicate Leading H1',
  transforms: [dedupLeadingH1Transform],
};

export default plugin;
