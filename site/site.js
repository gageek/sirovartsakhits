document.addEventListener('DOMContentLoaded', () => {
  // Mobile menu toggle
  const btn = document.querySelector('.sa-menu-toggle');
  const nav = document.querySelector('.sa-nav');
  if (btn && nav) {
    btn.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', String(open));
    });
  }

  // Lightbox for galleries
  const triggers = Array.from(document.querySelectorAll('.sa-lightbox-trigger'));
  if (triggers.length > 0) {
    const modal = document.getElementById('sa-lightbox');
    const modalImg = modal.querySelector('img');
    let idx = 0;

    const show = (i) => {
      idx = (i + triggers.length) % triggers.length;
      modalImg.src = triggers[idx].getAttribute('href');
      modalImg.alt = triggers[idx].dataset.caption || '';
      modal.hidden = false;
      document.body.style.overflow = 'hidden';
    };

    const close = () => {
      modal.hidden = true;
      modalImg.src = '';
      document.body.style.overflow = '';
    };

    triggers.forEach((t, i) => {
      t.addEventListener('click', (e) => {
        e.preventDefault();
        show(i);
      });
    });

    modal.querySelector('.sa-lightbox-close').addEventListener('click', close);
    modal.querySelector('.sa-lightbox-prev').addEventListener('click', () => show(idx - 1));
    modal.querySelector('.sa-lightbox-next').addEventListener('click', () => show(idx + 1));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => {
      if (modal.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(idx - 1);
      if (e.key === 'ArrowRight') show(idx + 1);
    });
  }
});
